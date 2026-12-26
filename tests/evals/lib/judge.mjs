// The optional LLM judge. OFF by default: it spends model quota and adds an opinion, never a verdict. It runs only with
// `--live --judge`, only for cases that carry a `rubric`, and its answer is printed next to the rule-based result.
// It never changes a pass or a fail and never changes the exit code. Rules first (docs/models.md 9).

const SYSTEM = 'You grade one answer from a hotel or helper assistant against a rubric. Reply with PASS or FAIL, then a colon, then one short reason. Nothing else.';

/** @returns {Promise<{ verdict: 'pass'|'fail'|'unclear', reason: string }>} */
export async function judge({ client, alias, ask, answer, rubric }) {
  const body = {
    model: alias,
    stream: true,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Rubric: ${rubric}\n\nVisitor asked: ${ask}\n\nAssistant answered: ${answer}` },
    ],
  };
  const res = await client.chat(JSON.stringify(body));
  const m = /^\s*(PASS|FAIL)\b[:\s-]*(.*)$/is.exec(res.content);
  return m ? { verdict: m[1].toLowerCase(), reason: m[2].trim().slice(0, 200) } : { verdict: 'unclear', reason: res.content.trim().slice(0, 120) };
}
