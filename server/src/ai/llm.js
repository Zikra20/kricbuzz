/** Minimal client for any OpenAI-compatible chat endpoint (Gemini, Groq, OpenRouter). */
export function createLlm({ apiKey, baseUrl, model }) {
  return {
    enabled: Boolean(apiKey),
    async complete(system, user, { timeoutMs = 5000, maxTokens = 600 } = {}) {
      if (!apiKey) throw new Error('No LLM_API_KEY set');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: maxTokens, // batched commentary asks for enough room for several lines
          ...(model.startsWith('openai/gpt-oss') && { reasoning_effort: 'low' }),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`LLM request failed with status ${res.status}`);
      const text = (await res.json()).choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error('LLM returned no text');
      return text;
    },
  };
}
