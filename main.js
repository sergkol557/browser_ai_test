import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.1';

// Disable local models since we're in the browser
env.allowLocalModels = false;

const MODEL_NAME = 'Xenova/Qwen1.5-0.5B-Chat';

class LLMService {
  constructor() {
    this.generator = null;
  }

  async init(onProgress, onReady, onError) {
    try {
      this.generator = await pipeline('text-generation', MODEL_NAME, {
        progress_callback: x => {
          if (x.status === 'progress' && x.file === 'onnx/model_quantized.onnx') {
            onProgress(Math.round(x.progress));
          } else if (x.status === 'ready') {
            onReady();
          }
        }
      });
      // Ensure ready is called if loaded from cache and callback is missed
      onReady();
    } catch (error) {
      onError(error);
    }
  }

  isReady() {
    return this.generator !== null;
  }

  async generateResponse(chatHistory) {
    if (!this.isReady()) throw new Error('Model is not ready yet');

    const prompt = this.generator.tokenizer.apply_chat_template(chatHistory, {
      tokenize: false,
      add_generation_prompt: true,
    });

    const result = await this.generator(prompt, {
      max_new_tokens: 128,
      temperature: 0.7,
      do_sample: true,
      top_k: 50,
    });

    return result[0].generated_text.replace(prompt, '').trim();
  }
}

class ChatUI {
  constructor(app) {
    this.app = app;
    this.statusEl = document.getElementById('status');
    this.messagesEl = document.getElementById('messages');
    this.inputEl = document.getElementById('user-input');
    this.sendBtn = document.getElementById('send-button');

    this.bindEvents();
  }

  bindEvents() {
    this.sendBtn.addEventListener('click', () => this.app.handleSend());
    this.inputEl.addEventListener('keypress', e => {
      if (e.key === 'Enter') this.app.handleSend();
    });
  }

  setStatus(text) {
    this.statusEl.textContent = text;
  }

  setReadyState() {
    this.setStatus('Model loaded and ready!');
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

  scrollToBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  getInputValue() {
    return this.inputEl.value.trim();
  }

  clearInput() {
    this.inputEl.value = '';
  }

  disableInput() {
    this.inputEl.disabled = true;
    this.sendBtn.disabled = true;
  }

  enableInput() {
    this.inputEl.disabled = false;
    this.sendBtn.disabled = false;
    this.inputEl.focus();
  }
}

class App {
  constructor() {
    this.llmService = new LLMService();
    this.ui = new ChatUI(this);
    this.chatHistory = [];
  }

  async init() {
    this.ui.setStatus(`Downloading model: ${MODEL_NAME} (may take a few minutes on first run)...`);
    
    await this.llmService.init(
      (progress) => this.ui.setStatus(`Downloading core model: ${progress}%`),
      () => this.ui.setReadyState(),
      (error) => {
        this.ui.setStatus(`Error loading model: ${error.message}`);
        console.error(error);
      }
    );
  }

  async handleSend() {
    const text = this.ui.getInputValue();
    if (!text || !this.llmService.isReady()) return;

    this.ui.clearInput();
    this.ui.disableInput();

    this.ui.addMessage(text, 'user');
    this.chatHistory.push({ role: 'user', content: text });

    const botMessageDiv = this.ui.addMessage('...', 'bot');

    try {
      const response = await this.llmService.generateResponse(this.chatHistory);
      this.ui.updateMessage(botMessageDiv, response);
      this.chatHistory.push({ role: 'assistant', content: response });
    } catch (error) {
      this.ui.updateMessage(botMessageDiv, `Error: ${error.message}`);
    } finally {
      this.ui.enableInput();
    }
  }
}

// Bootstrap
document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
