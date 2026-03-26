import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.1';
import { VectorDB } from './db.js';

env.allowLocalModels = false;
const CHAT_MODEL = 'Xenova/Qwen1.5-0.5B-Chat';
const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';

const db = new VectorDB();
let generator = null;
let embedder = null;

// Utils
function cosineSimilarity(vecA, vecB) {
  let dotProduct = 0; let normA = 0; let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i]; normA += vecA[i] * vecA[i]; normB += vecB[i] * vecB[i];
  }
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

function chunkText(text, maxChars = 400) {
  const words = text.split(/\s+/);
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;
  
  for (const word of words) {
    if (currentLength + word.length > maxChars && currentChunk.length > 0) {
      chunks.push(currentChunk.join(" "));
      currentChunk = []; currentLength = 0;
    }
    currentChunk.push(word); currentLength += word.length + 1;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk.join(" "));
  return chunks;
}

const send = (type, payload = {}) => self.postMessage({ type, ...payload });

async function initModels() {
  try {
    await db.init();
    updateDbCount();
    
    embedder = await pipeline('feature-extraction', EMBED_MODEL, {
      progress_callback: x => {
        if (x.status === 'progress' && x.file.endsWith('.onnx')) {
          send('status', { text: `Loading embedding model: ${Math.round(x.progress)}%` });
        }
      }
    });

    generator = await pipeline('text-generation', CHAT_MODEL, {
      progress_callback: x => {
        if (x.status === 'progress' && x.file.endsWith('.onnx')) {
          send('status', { text: `Loading chat model: ${Math.round(x.progress)}%` });
        }
      }
    });
    
    send('ready');
  } catch (error) {
    send('error', { message: error.message });
  }
}

async function updateDbCount() {
  const count = await db.getCount();
  send('db_count', { count });
}

async function handleUpload(text, filename) {
  send('rag_status', { text: `Parsing ${filename}...` });
  const chunks = chunkText(text, 400); 
  send('rag_status', { text: `Embedding ${chunks.length} chunks...` });
  
  const docs = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (i % 5 === 0) send('rag_status', { text: `Processing vectors: chunk ${i+1}/${chunks.length}` });
    const output = await embedder(chunk, { pooling: 'mean', normalize: true });
    docs.push({ text: chunk, embedding: Array.from(output.data) });
  }

  send('rag_status', { text: `Saving to DB...` });
  await db.addDocuments(docs);
  send('rag_status', { text: `Successfully added ${filename}!` });
  updateDbCount();
}

async function handleGenerate(chatHistory, queryText, temperature = 0.3) {
  try {
    const count = await db.getCount();
    let contextDocs = [];
    
    if (count > 0) {
      const output = await embedder(queryText, { pooling: 'mean', normalize: true });
      const queryEmb = Array.from(output.data);
      const allDocs = await db.getAllDocuments();
      const scoredDocs = allDocs.map(doc => ({ text: doc.text, score: cosineSimilarity(queryEmb, doc.embedding) }));
      scoredDocs.sort((a, b) => b.score - a.score);
      contextDocs = scoredDocs.slice(0, 3);
    }

    let historyCopy = [...chatHistory];
    if (contextDocs.length > 0) {
      const lastMsg = historyCopy.pop();
      const contextStr = contextDocs.map((c, i) => `[Context ${i+1}]: ${c.text}`).join('\n');
      historyCopy.push({ 
        role: 'user', 
        content: `Context information:\n${contextStr}\n\nQuestion: ${lastMsg.content}\n\nInstruction: Answer the question using only the provided context. Do not repeat the context itself in your answer.` 
      });
    }

    const prompt = generator.tokenizer.apply_chat_template(historyCopy, { tokenize: false, add_generation_prompt: true });
    
    const result = await generator(prompt, { max_new_tokens: 256, temperature, do_sample: true, top_k: 50 });
    const responseText = result[0].generated_text.replace(prompt, '').trim();

    send('response', { text: responseText, contextFound: contextDocs.length > 0, docs: contextDocs });
  } catch (error) {
    send('error', { message: error.message });
  }
}

self.addEventListener('message', async (e) => {
  const { type, payload } = e.data;
  
  try {
    if (type === 'init') {
      await initModels();
    } else if (type === 'uploadText') {
      await handleUpload(payload.text, payload.filename);
    } else if (type === 'generate') {
      await handleGenerate(payload.chatHistory, payload.queryText, payload.temperature);
    } else if (type === 'clearDB') {
      await db.clear();
      await updateDbCount();
      send('rag_status', { text: `Cache Cleared!` });
    }
  } catch (err) {
    send('error', { message: err.message });
  }
});
