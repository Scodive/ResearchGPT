import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retrieveSources } from '../skills/researchgpt/scripts/lib/literature.mjs';
import { validateStage } from '../skills/researchgpt/scripts/lib/schema.mjs';

test('Crossref search records indexed identities and distinguishes abstracts from metadata', async () => {
  const work = { DOI: '10.1234/Example', title: ['An A &amp; B method'], type: 'journal-article', author: [{ given: 'A', family: 'Researcher' }], issued: { 'date-parts': [[2022]] } };
  const fetchImpl = async (url, options) => {
    assert.equal(url.hostname, 'api.crossref.org');
    assert.equal(url.searchParams.get('query.bibliographic'), 'citation checking');
    assert.equal(options.headers.Authorization, undefined);
    return Response.json({ message: { items: [{...work, abstract:'<jats:p>Studies &#38; evidence.</jats:p>'}, work, {...work, DOI:'10.1234/next', author:[{name:'Study Group'}]}, {...work, DOI:undefined}] } });
  };
  const value = await retrieveSources('citation checking', { fetchImpl });
  validateStage('sources', value);
  assert.equal(value.sources.length, 2);
  assert.equal(value.sources[0].title, 'An A & B method');
  assert.match(value.sources[0].notes, /Studies & evidence/);
  assert.deepEqual(value.sources.map(s=>s.readLevel), ['abstract', 'metadata']);
  assert.deepEqual(value.sources[1].authors, ['Study Group']);
});

test('an empty catalog search and an unavailable catalog have separate outcomes', async () => {
  const empty = await retrieveSources('test', { fetchImpl: async () => Response.json({message:{items:[]}}) });
  validateStage('sources', empty);
  assert.match(empty.limitations.join(' '), /coverage is missing/);
  await assert.rejects(retrieveSources('test', { fetchImpl: async () => new Response(null, {status:429}) }), /Crossref.*HTTP 429/);
});
