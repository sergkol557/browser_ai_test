class ChatUI {
  constructor(app) {
    this.app = app;
    this.statusEl = document.getElementById('status');
    this.messagesEl = document.getElementById('messages');
    this.inputEl = document.getElementById('user-input');
    this.sendBtn = document.getElementById('send-button');
    
    this.fileUpload = document.getElementById('file-upload');
    this.uploadBtn = document.getElementById('upload-btn');
    this.clearDbBtn = document.getElementById('clear-db-btn');
    this.ragStatusEl = document.getElementById('rag-status');

    this.bindEvents();
  }

  bindEvents() {
    this.sendBtn.addEventListener('click', () => this.app.handleSend());
    this.inputEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.app.handleSend();
      }
    });
    this.fileUpload.addEventListener('change', (e) => this.app.handleFileUpload(e));
    this.clearDbBtn.addEventListener('click', () => this.app.clearDB());
    this.uploadBtn.addEventListener('click', () => this.fileUpload.click());
  }

  setStatus(text) { this.statusEl.textContent = text; }
  setRagStatus(text) { this.ragStatusEl.textContent = text; }
  setDbCount(count) { this.ragStatusEl.textContent = `Indexed vectors: ${count}`; }

  setReadyState() {
    this.setStatus('Models loaded! Running smoothly in Web Worker.');
    this.inputEl.disabled = false;
    this.sendBtn.disabled = false;
    this.inputEl.focus();
  }

  addMessage(text, sender) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${sender}`;
    msgDiv.textContent = text;
    this.messagesEl.appendChild(msgDiv);
    this.scrollToBottom();
    return msgDiv;
  }

  updateMessage(msgDiv, text) {
    msgDiv.textContent = text;
    this.scrollToBottom();
  }

  scrollToBottom() { this.messagesEl.scrollTop = this.messagesEl.scrollHeight; }
  getInputValue() { return this.inputEl.value.trim(); }
  clearInput() { this.inputEl.value = ''; }
  disableInput() { this.inputEl.disabled = true; this.sendBtn.disabled = true; }
  enableInput() { this.inputEl.disabled = false; this.sendBtn.disabled = false; this.inputEl.focus(); }
}

class App {
  constructor() {
    this.ui = new ChatUI(this);
    this.chatHistory = [];
    
    // Initialize Web Worker using ES Modules to support Transformers.js
    this.worker = new Worker('/js/worker.js', { type: 'module' });
    this.isReady = false;
    this.pendingBotMessageDiv = null;
    
    this.setupWorker();
  }

  setupWorker() {
    this.worker.addEventListener('message', (e) => {
      const { type, ...payload } = e.data;
      
      switch (type) {
        case 'status':
          this.ui.setStatus(payload.text);
          break;
        case 'ready':
          this.isReady = true;
          this.ui.setReadyState();
          break;
        case 'error':
          console.error("Worker Error:", payload.message);
          this.ui.setStatus(`Error: ${payload.message}`);
          if (this.pendingBotMessageDiv) {
            this.ui.updateMessage(this.pendingBotMessageDiv, `Error: ${payload.message}`);
            this.ui.enableInput();
          }
          break;
        case 'rag_status':
          this.ui.setRagStatus(payload.text);
          break;
        case 'db_count':
          this.ui.setDbCount(payload.count);
          break;
        case 'response':
          if (this.pendingBotMessageDiv) {
            this.ui.updateMessage(this.pendingBotMessageDiv, payload.text);
            this.chatHistory.push({ role: 'assistant', content: payload.text });
            this.ui.enableInput();
            this.pendingBotMessageDiv = null;
            
            if (payload.contextFound) {
              console.log("Response generated using RAG Database context.");
            }
          }
          break;
      }
    });
  }

  init() {
    this.ui.setStatus(`Waking up Web Worker...`);
    this.worker.postMessage({ type: 'init' });
  }

  async handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (!this.isReady) {
      alert("Please wait for models to finish loading first.");
      return;
    }

    const text = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.readAsText(file);
    });

    // Send the raw text to the worker to compute embeddings in background
    this.worker.postMessage({ 
      type: 'uploadText', 
      payload: { text, filename: file.name } 
    });
    
    this.ui.fileUpload.value = ''; // Reset
  }

  clearDB() {
    this.worker.postMessage({ type: 'clearDB' });
  }

  handleSend() {
    const text = this.ui.getInputValue();
    if (!text || !this.isReady) return;

    this.ui.clearInput();
    this.ui.disableInput();

    this.ui.addMessage(text, 'user');
    this.chatHistory.push({ role: 'user', content: text });

    this.pendingBotMessageDiv = this.ui.addMessage('🔍 Generating response...', 'bot');

    // Offload the heavy search and generation to the Worker
    this.worker.postMessage({ 
      type: 'generate', 
      payload: { chatHistory: this.chatHistory, queryText: text } 
    });
  }
}

// Bootstrap
document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
