/**
 * Provider presets — quick-fill buttons for common OpenAI-compatible providers.
 * Each preset only fills Base URL and Model; the player's API key is never touched.
 */
export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hint: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'ollama',
    name: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
    hint: 'Free and local. Install Ollama, pull a model, and start it with OLLAMA_ORIGINS=* so the browser can connect.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    hint: 'Cloud provider. Paste an API key from your OpenAI account; edit Model to any chat model you can use.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    hint: 'Cloud provider. Requires an OpenRouter API key; model names use the vendor/model format.',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    hint: 'Cloud provider with fast open models. Paste a Groq API key.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hint: 'Cloud provider. Requires a DeepSeek API key.',
  },
];
