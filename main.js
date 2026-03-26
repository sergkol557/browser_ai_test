import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.1';
import { VectorDB } from './db.js';

// Disable local models since we're in the browser
env.allowLocalModels = false;

const CHAT_MODEL = 'Xenova/Qwen1.5-0.5B-Chat';
const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';

// Utility for comparing vectors
function cosineSimilarity(vecA, vecB) {
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Utility to split large text into overlapping chunks
function chunkText(text, maxChars = 400) {
  const words = text.split(/\s+/);
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;
  
  for (const word of words) {
    if (currentLength + word.length > maxChars && currentChunk.length > 0) {
      chunks.push(currentChunk.join(" "));
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(word);
    currentLength += word.length + 1;
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join(" "));
  }
  return chunks;
}

class LLMService {
  constructor() {
    this.generator = null;
    this.embedder = null;
  }

  async init(onProgress, onReady, onError) {
    try {
      // 1. Load small embedding model
      this.embedder = await pipeline('feature-extraction', EMBED_MODEL, {
        progress_callback: x => {
          if (x.status === 'progress' && x.file.endsWith('.onnx')) {
            onProgress(`Loading embedding model: ${Math.round(x.progress)}%`);
          }
        }
      });
      // 2. Load chat model
      this.generator = await pipeline('text-generation', CHAT_MODEL, {
        progress_callback: x => {
          if (x.status === 'progress' && x.file.endsWith('.onnx')) {
            onProgress(`Loading chat model: ${Math.round(x.progress)}%`);
          }
        }
      });
      // Ensure ready is called
      onReady();
    } catch (error) {
      onError(error);
    }
  }

  isReady() {
    return this.generator !== null && this.embedder !== null;
  }
  
  async getEmbedding(text) {
    const output = await this.embedder(text, { pooling: 'mean', normalize: true });
    return Array.from(output.data);
  }

  async generateResponse(chatHistory, contextChunks = []) {
    if (!this.isReady()) throw new Error('Model is not ready yet');

    // Copy so we don't pollute UI history
    let historyCopy = [...chatHistory];
    
    if (contextChunks.length > 0) {
      const lastMsg = historyCopy.pop();
      const contextStr = contextChunks.map((c, i) => `[Context ${i+1}]: ${c.text}`).join('\n');
      const augmentedContent = `Based on the following context, please answer the question.\n\nContext:\n${contextStr}\n\nQuestion: ${lastMsg.content}`;
      historyCopy.push({ role: 'user', content: augmentedContent });
    }

    const prompt = this.generator.tokenizer.apply_chat_template(historyCopy, {
      tokenize: false,
      add_generation_prompt: true,
    });

    const result = await this.generator(prompt, {
      max_new_tokens: 256,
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
    
    this.fileUpload = document.getElementById('file-upload');
    this.uploadBtn = document.getElementById('upload-btn');
    this.clearDbBtn = document.getElementById('clear-db-btn');
    this.ragStatusEl = document.getElementById('rag-status');

    this.bindEvents();
  }

  bindEvents() {
    this.sendBtn.addEventListener('click', () => this.app.handleSend());
    this.inputEl.addEventListener('keypress', e => {
      if (e.key === 'Enter') this.app.handleSend();
    });
    this.fileUpload.addEventListener('change', (e) => this.app.handleFileUpload(e));
    this.clearDbBtn.addEventListener('click', () => this.app.clearDB());
    this.uploadBtn.addEventListener('click', () => this.fileUpload.click());
  }

  setStatus(text) {
    this.statusEl.textContent = text;
  }

  setRagStatus(text) {
    this.ragStatusEl.textContent = text;
  }

  setReadyState() {
    this.setStatus('Models loaded and ready for RAG!');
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
    this.db = new VectorDB();
    this.chatHistory = [];
  }

  async init() {
    this.ui.setStatus(`Downloading models (may take a few minutes)...`);
    
    await this.db.init();
    await this.updateDBStatus();
    
    await this.llmService.init(
      (progress) => this.ui.setStatus(progress),
      () => this.ui.setReadyState(),
      (error) => {
        this.ui.setStatus(`Error loading models: ${error.message}`);
        console.error(error);
      }
    );
  }

  async updateDBStatus() {
    const count = await this.db.getCount();
    this.ui.setRagStatus(`Indexed vectors: ${count}`);
  }

  async handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (!this.llmService.isReady()) {
      alert("Please wait for models to finish loading first.");
      return;
    }

    this.ui.setRagStatus(`Parsing ${file.name}...`);
    
    const text = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.readAsText(file);
    });

    // Chunk size 400 chars ~ 100 tokens
    const chunks = chunkText(text, 400); 
    this.ui.setRagStatus(`Embedding ${chunks.length} chunks...`);

    const documentsToSave = [];
    
    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        this.ui.setRagStatus(`Processing vectors: chunk ${i+1}/${chunks.length}`);
        const embedding = await this.llmService.getEmbedding(chunk);
        documentsToSave.push({ text: chunk, embedding });
    }

    this.ui.setRagStatus(`Saving to IndexedDB...`);
    await this.db.addDocuments(documentsToSave);
    
    this.ui.setRagStatus(`Successfully added ${file.name}!`);
    setTimeout(() => this.updateDBStatus(), 3000);
    
    // Reset file input
    this.ui.fileUpload.value = '';
  }

  async clearDB() {
    await this.db.clear();
    await this.updateDBStatus();
  }

  async searchSimilarContext(query) {
    const count = await this.db.getCount();
    if (count === 0) return [];

    const queryEmbedding = await this.llmService.getEmbedding(query);
    const allDocs = await this.db.getAllDocuments();

    // Calculate Cosine Similarity
    const scoredDocs = allDocs.map(doc => {
      return {
        text: doc.text,
        score: cosineSimilarity(queryEmbedding, doc.embedding)
      };
    });

    // Sort by descending score and take top 3
    scoredDocs.sort((a, b) => b.score - a.score);
    return scoredDocs.slice(0, 3);
  }

  async handleSend() {
    const text = this.ui.getInputValue();
    if (!text || !this.llmService.isReady()) return;

    this.ui.clearInput();
    this.ui.disableInput();

    this.ui.addMessage(text, 'user');
    this.chatHistory.push({ role: 'user', content: text });

    const botMessageDiv = this.ui.addMessage('🔍 Searching memory & thinking...', 'bot');

    try {
      const relevantDocs = await this.searchSimilarContext(text);
      if (relevantDocs.length > 0) {
        console.log("RAG context found:", relevantDocs); // Dev view
      }

      const response = await this.llmService.generateResponse(this.chatHistory, relevantDocs);
      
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
