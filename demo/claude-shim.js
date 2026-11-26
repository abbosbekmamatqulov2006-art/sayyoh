/* Sayyoh serverida (claude.ai'dan tashqarida) AI chat ishlashi uchun: window.claude.use('sample') -> /api/ai/chat.
   claude.ai artifakti ichida haqiqiy window.claude bor, bu fayl hech narsa qilmaydi. */
(function () {
  if (window.claude) return;
  async function sample(msgs, opts) {
    opts = opts || {};
    const tools = (opts.tools || []).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const byName = Object.fromEntries((opts.tools || []).map((t) => [t.name, t]));
    const messages = msgs.map((m) => ({ role: m.role, content: m.content }));
    let text = '';
    for (let round = 0; round < 8; round++) {
      const r = await fetch('/api/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages, tools }) });
      if (r.status === 429) return { text: "Hozir so'rovlar juda ko'p — bir ozdan keyin qayta urinib ko'ring." };
      if (!r.ok) throw new Error('ai ' + r.status);
      const res = await r.json();
      const blocks = res.content || [];
      text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (text && opts.onText) try { opts.onText({ text }); } catch (e) {}
      const uses = blocks.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) break;
      messages.push({ role: 'assistant', content: blocks });
      const results = [];
      for (const u of uses) {
        let out;
        try { out = byName[u.name] ? await byName[u.name].execute(u.input || {}) : { error: 'unknown tool' }; } catch (e) { out = { error: String(e) }; }
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 30000) });
      }
      messages.push({ role: 'user', content: results });
    }
    return { text };
  }
  window.claude = { use: async (name) => (name === 'sample' ? sample : null) };
})();
