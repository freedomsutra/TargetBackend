const fetch = global.fetch || require('node-fetch');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-pro-1.0';
const GEMINI_API_URL = process.env.GEMINI_API_URL || 'https://gemini.googleapis.com/v1/models';

const API_KEYS = [];
if (process.env.GEMINI_API_KEY_1) API_KEYS.push(process.env.GEMINI_API_KEY_1);
if (process.env.GEMINI_API_KEY_2) API_KEYS.push(process.env.GEMINI_API_KEY_2);
if (process.env.GEMINI_API_KEY_3) API_KEYS.push(process.env.GEMINI_API_KEY_3);

let currentKeyIndex = 0;

function getNextKey() {
  if (API_KEYS.length === 0) return null;
  const key = API_KEYS[currentKeyIndex];
  currentKeyIndex = (currentKeyIndex + 1) % API_KEYS.length;
  return key;
}

async function callGemini(prompt) {
  if (API_KEYS.length === 0) {
    throw new Error('No Gemini API key configured. Set GEMINI_API_KEY_1 and/or GEMINI_API_KEY_2.');
  }

  const tried = [];

  for (let attempt = 0; attempt < API_KEYS.length; attempt += 1) {
    const key = getNextKey();
    if (!key || tried.includes(key)) continue;
    tried.push(key);

    try {
      const modelEndpoint = `${GEMINI_API_URL}/${GEMINI_MODEL}:generate`;
      const response = await fetch(modelEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          prompt: {
            text: prompt,
          },
          temperature: 0.25,
          max_output_tokens: 800,
        }),
      });

      if (response.status === 429 || response.status === 503) {
        // rate limit or temporary unavailable, try next key
        continue;
      }

      const result = await response.json();
      if (!response.ok) {
        const msg = result.error || result.message || `Gemini request failed with status ${response.status}`;
        throw new Error(msg);
      }

      if (result?.candidates?.length > 0 && result.candidates[0]?.content) {
        return result.candidates[0].content;
      }

      // fallback for various Gemini formats
      if (result?.output?.[0]?.content?.[0]?.text) {
        return result.output[0].content[0].text;
      }

      throw new Error('Unknown Gemini response format');
    } catch (err) {
      // if it's throttling or network issue, try next key
      if (/rate limit|429|503|quota/i.test(err.message)) {
        continue;
      }
      throw err;
    }
  }

  throw new Error('All Gemini API keys are currently rate limited or unavailable.');
}

function buildQuizPrompt({ classStandard, subject, chapter, numQuestions = 10 }) {
  return `Generate ${numQuestions} multiple-choice questions for Class ${classStandard} ${subject}, topic "${chapter}". ` +
    'For each question provide exactly one correct option (A/B/C/D), four options, and the explanation in JSON format like: ' +
    '[{"question": "...","options": ["...","...","...","..."],"correct_answer": "A","explanation": "..."}]. ' +
    'Ensure the output is strictly valid JSON with a top-level key \'questions\'.';
}

async function generateQuizFromAI({ classStandard, subject, chapter, numQuestions = 10 }) {
  const prompt = buildQuizPrompt({ classStandard, subject, chapter, numQuestions });
  const text = await callGemini(prompt);

  // JSON cleanup
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch (parseError) {
    // try to extract JSON substring
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      payload = JSON.parse(jsonMatch[0]);
    } else {
      throw new Error(`Failed to parse Gemini output as JSON: ${parseError.message}`);
    }
  }

  if (!payload || !Array.isArray(payload.questions) || payload.questions.length === 0) {
    throw new Error('Gemini output did not include questions array or it is empty.');
  }

  return payload.questions.map((q, idx) => ({
    question: q.question || q.text || `Question ${idx + 1}`,
    options: q.options || q.opts || [],
    correct_answer: q.correct_answer || q.correctOption || 'A',
    explanation: q.explanation || '',
    marks: q.marks || 1,
  }));
}

module.exports = {
  callGemini,
  generateQuizFromAI,
};
