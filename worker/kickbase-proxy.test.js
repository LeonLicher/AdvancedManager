import assert from 'node:assert/strict'
import test from 'node:test'
import worker from './kickbase-proxy.js'

test('only live event titles request German from Kickbase', async (t) => {
    const upstream = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ it: [{ i: 1, ti: 'Tor (Stürmer)' }] })
    )

    for (const [path, language] of [
        ['/v4/live/eventtypes', 'de-DE'],
        ['/v4/live/eventtypes/?v=1', 'de-DE'],
        ['/v4/leagues', null],
    ]) {
        const request = new Request(`https://proxy.test${path}`, {
            headers: {
                Origin: 'http://localhost:5173',
                'Accept-Language': 'en-US',
                Authorization: 'Bearer test',
            },
        })
        const response = await worker.fetch(request, {})
        const [url, { headers }] = upstream.mock.calls.at(-1).arguments
        assert.equal(url, `https://api.kickbase.com${path}`)
        assert.equal(headers.get('Accept-Language'), language)
        assert.equal(headers.get('Authorization'), 'Bearer test')
        assert.equal((await response.json()).it[0].ti, 'Tor (Stürmer)')
    }
})
