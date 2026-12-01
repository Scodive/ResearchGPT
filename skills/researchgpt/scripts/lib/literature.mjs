import { parseSourceLimit } from './research-budget.mjs';
import { createHash } from 'node:crypto';

const worksUrl = 'https://api.crossref.org/works';
const fields = ['DOI', 'title', 'author', 'issued', 'abstract', 'type'];
const types = new Set(['journal-article', 'proceedings-article', 'posted-content', 'book-chapter', 'monograph']);
const namedEntities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function plainText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, entity) => {
    if (entity[0] !== '#') return namedEntities[entity.toLowerCase()];
    const number = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : ' ';
  }).replace(/\s+/g, ' ').trim();
}

function record(item, accessedAt) {
  const doi = typeof item?.DOI === 'string' ? item.DOI.trim().toLowerCase() : '';
  const title = plainText(item?.title?.[0]);
  const year = item?.issued?.['date-parts']?.[0]?.[0];
  if (!types.has(item?.type) || !/^10\.\d{4,9}\/\S+$/.test(doi) || !title || !Number.isInteger(year) || year < 1600 || year > 2100) return;
  const authors = (Array.isArray(item.author) ? item.author : []).map(a => plainText(a?.name) || [plainText(a?.given), plainText(a?.family)].filter(Boolean).join(' ')).filter(Boolean);
  if (!authors.length) return;
  const abstract = plainText(item.abstract);
  return {
    id: 'work-' + createHash('sha256').update(doi).digest('hex').slice(0, 14),
    title, authors: authors.slice(0, 500), year, doi,
    url: 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/'), accessedAt,
    readLevel: abstract ? 'abstract' : 'metadata',
    notes: abstract ? 'Crossref deposited abstract (first 2400 characters): ' + abstract.slice(0, 2400) : 'Crossref bibliographic record only. No abstract was supplied.'
  };
}

// Accept a short bibliographic query. No model credential is ever sent to Crossref.
export async function retrieveSources(query, { signal, fetchImpl = fetch, maxSources = 10 } = {}) {
  const terms = typeof query === 'string' ? query.trim().replace(/\s+/g, ' ').slice(0, 300) : '';
  if (!terms) throw new Error('A non-empty literature search query is required.');
  const limit = parseSourceLimit(maxSources);
  const url = new URL(worksUrl);
  url.search = new URLSearchParams({ 'query.bibliographic': terms, rows: String(2 * limit), select: fields.join(',') });
  const deadline = AbortSignal.timeout(30000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response;
  try {
    response = await fetchImpl(url, { signal: requestSignal, redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'ResearchGPT/2.0 (https://github.com/Scodive/ResearchGPT)' } });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const payload = await response.json();
    const items = payload.message?.items;
    if (!Array.isArray(items)) throw new Error('invalid works response');
    const accessedAt = new Date().toISOString().slice(0, 10);
    const byDoi = new Map();
    for (const item of items) {
      const source = record(item, accessedAt);
      if (source && !byDoi.has(source.doi)) byDoi.set(source.doi, source);
      if (byDoi.size === limit) break;
    }
    const sources = [...byDoi.values()];
    return {
      schemaVersion: 1, sources,
      searchLog: [{ query: terms, url: url.href, outcome: 'Returned ' + items.length + ' records. Retained ' + sources.length + ' distinct scholarly works with DOI, authors, title and year.' }],
      limitations: [
        'One Crossref bibliographic search. Results are candidates ranked by the index. Assess their relevance before citing.',
        'This adapter reads deposited metadata and available abstract excerpts. Full text, claim support and coverage of preprints have not been independently verified.',
        ...(sources.length ? [] : ['No usable indexed works were returned for this query. Literature coverage is missing.'])
      ]
    };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    const detail = deadline.aborted ? 'request timed out' : response && !response.ok ? 'HTTP ' + response.status : 'service unavailable or invalid response';
    throw new Error('Crossref literature search failed (' + detail + '). Check connectivity and resume the sources stage.', { cause: error });
  }
}
