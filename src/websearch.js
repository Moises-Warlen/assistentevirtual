/**
 * Busca rápida gratuita na web (DuckDuckGo Instant Answer + Wikipedia PT-BR)
 * sem depender de cota paga de Grounding.
 */
export async function pesquisarNaWeb(consulta = '', { fetchImpl = globalThis.fetch } = {}) {
  const q = String(consulta || '').trim().slice(0, 200);
  if (!q) return { consulta: '', resumo: '' };

  const resultados = [];

  try {
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
    const r = await fetchImpl(ddgUrl, { signal: AbortSignal.timeout(4500) });
    if (r.ok) {
      const data = await r.json();
      if (data.AbstractText) resultados.push(data.AbstractText);
      if (Array.isArray(data.RelatedTopics)) {
        for (const item of data.RelatedTopics.slice(0, 3)) {
          if (item?.Text) resultados.push(item.Text);
        }
      }
    }
  } catch {
    // fallback para Wikipedia
  }

  if (!resultados.length) {
    try {
      const wikiUrl = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&utf8=1&srlimit=3`;
      const r = await fetchImpl(wikiUrl, { signal: AbortSignal.timeout(4500) });
      if (r.ok) {
        const data = await r.json();
        const lista = data?.query?.search || [];
        for (const item of lista) {
          const limpo = String(item.snippet || '').replace(/<[^>]+>/g, '').trim();
          if (limpo) resultados.push(`${item.title}: ${limpo}`);
        }
      }
    } catch {
      // ignora
    }
  }

  return {
    consulta: q,
    resumo: resultados.join(' | ').slice(0, 800),
  };
}
