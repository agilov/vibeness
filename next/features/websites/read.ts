/** The text of an answer as it comes. A website decides how long that is, so there is an end to it. */
export async function* readUpTo({ body }: Response, most: number): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let size = 0;
  // Whoever stops reading ends the request.
  for await (const chunk of (body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    if ((size += chunk.length) > most) throw new Error('The answer of the website is too long');
    yield decoder.decode(chunk, { stream: true });
  }
}
