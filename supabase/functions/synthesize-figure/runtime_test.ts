import { readBoundedBody } from './azure-response.ts'

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) throw new Error(message)
}

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`)
}

async function assertRejects(callback: () => Promise<unknown>): Promise<void> {
  let rejected = false
  try {
    await callback()
  } catch {
    rejected = true
  }
  assert(rejected, 'Expected promise to reject')
}

Deno.test('reads a streamed Azure response within the configured bound', async () => {
  const response = new Response(new Blob([new Uint8Array([1, 2]), new Uint8Array([3, 4])]).stream(), {
    headers: { 'Content-Type': 'audio/mpeg' },
  })
  const audio = await readBoundedBody(response, 4)

  assertEquals(audio.byteLength, 4)
  assertEquals(Array.from(audio).join(','), '1,2,3,4')
})

Deno.test('rejects Azure content length above the configured bound', async () => {
  const response = new Response(new Uint8Array([1]), {
    headers: { 'Content-Length': '5', 'Content-Type': 'audio/mpeg' },
  })
  await assertRejects(() => readBoundedBody(response, 4))
})

Deno.test('stops a streamed Azure response that crosses the configured bound', async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4, 5]), {
    headers: { 'Content-Type': 'audio/mpeg' },
  })
  await assertRejects(() => readBoundedBody(response, 4))
})
