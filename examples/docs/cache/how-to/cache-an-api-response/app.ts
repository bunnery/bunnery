import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

interface Weather {
  city: string;
  temperature: number;
}

const cache = createCache<Record<string, Weather>>({
  driver: memoryDriver(),
  ttl: 10 * 60 * 1_000, // ten minutes
});

async function fetchWeather(city: string) {
  console.log(`  (calling the API for ${city})`);
  const url = new URL("http://localhost:3000/weather");
  url.searchParams.set("city", city);
  const response = await fetch(url);
  if (!response.ok) {
    // Throw, so the cache never keeps a failed answer.
    throw new Error(`The API answered ${response.status}`);
  }
  return (await response.json()) as Weather;
}

function weather(city: string) {
  const key = `weather:${city}`;
  return cache.getOrSet(key, () => fetchWeather(city));
}

for (const city of ["Lagos", "Lagos", "Accra", "Lagos"]) {
  const answer = await weather(city);
  console.log(`${answer?.city}: ${answer?.temperature}°C`);
}

await cache.close();
