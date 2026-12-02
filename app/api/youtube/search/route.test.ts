import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

afterEach(() => vi.unstubAllGlobals());

it('loads a public video link without a YouTube API key', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    title: 'JAYANTI - NINA (Official Music Video) | Pop Sunda Gasentra',
    author_name: 'GASENTRA PAJAMPANGAN',
    thumbnail_url: 'https://i.ytimg.com/vi/MIYJR4qLUYc/hqdefault.jpg',
  })));
  const response = await GET(new NextRequest('https://synora.test/api/youtube/search?videoId=MIYJR4qLUYc'));
  const data = await response.json();

  expect(response.status).toBe(200);
  expect(data.results[0]).toMatchObject({
    id: 'MIYJR4qLUYc', channelTitle: 'GASENTRA PAJAMPANGAN', durationSeconds: 0,
  });
  expect(vi.mocked(fetch).mock.calls[0][0].toString()).toContain('youtube.com%2Fwatch%3Fv%3DMIYJR4qLUYc');
});

it('explains that keyword search needs an API key', async () => {
  const response = await GET(new NextRequest('https://synora.test/api/youtube/search?q=NINA'));
  expect(response.status).toBe(503);
  expect((await response.json()).error).toContain('API key');
});
