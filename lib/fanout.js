// Batas jumlah cabang yang ditarik bersamaan. Accurate punya batas
// pemanggilan API, jadi jangan menembak semua cabang sekaligus.
export async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  const size = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  const runners = Array.from({ length: size }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}
