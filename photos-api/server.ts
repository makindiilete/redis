import axios from "axios";
import express from "express";
import redis from "redis";

const API_URL = "https://jsonplaceholder.typicode.com";
const PORT = process.env.PORT ?? 3000;

/**
 * Redis client.
 *
 * With no options, it connects to the local Redis server (localhost:6379).
 * Deployed environments (dev, staging, production) each have their own Redis,
 * so pass that environment's URL, ideally from an environment variable:
 *
 * @example
 * redis.createClient({ url: process.env.REDIS_URL });
 * // REDIS_URL=redis://username:password@host:port (rediss:// for TLS)
 *
 * The URL can contain a password, so keep it out of the code and out of git.
 */
const redisClient = redis.createClient();
const DEFAULT_EXPIRATION = 3600;
await redisClient.connect();

const app = express();

// Returns the cached value for key. On a miss, calls fetchData and caches the result.
async function getOrSetCache<T>(key: string, fetchData: () => Promise<T>): Promise<T> {
  const cached = await redisClient.get(key);
  if (cached != null) {
    console.log(`Cache hit: ${key}`);
    return JSON.parse(cached);
  }

  console.log(`Cache miss: ${key}`);
  const data = await fetchData();
  await redisClient.setEx(key, DEFAULT_EXPIRATION, JSON.stringify(data));
  return data;
}

// GET /photos: all photos, or one album with ?albumId=1
app.get("/photos", async (req, res) => {
  const { albumId } = req.query;
  if (albumId !== undefined && (typeof albumId !== "string" || !/^[1-9]\d*$/.test(albumId))) {
    res.status(400).json({ error: "Album ID must be a positive number" });
    return;
  }

  // Each album gets its own cache entry
  const cacheKey = albumId ? `photos?albumId=${albumId}` : "photos";

  try {
    const photos = await getOrSetCache(cacheKey, async () => {
      const { data } = await axios.get(`${API_URL}/photos`, { params: { albumId } });
      return data;
    });
    res.json(photos);
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: "Could not fetch photos" });
  }
});

// GET /photos/:id: one photo
app.get("/photos/:id", async (req, res) => {
  const { id } = req.params;
  if (!/^[1-9]\d*$/.test(id)) {
    res.status(400).json({ error: "Photo ID must be a positive number" });
    return;
  }

  try {
    const photo = await getOrSetCache(`photo:${id}`, async () => {
      const { data } = await axios.get(`${API_URL}/photos/${id}`);
      return data;
    });
    res.json(photo);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    console.error(error);
    res.status(502).json({ error: "Could not fetch the photo" });
  }
});

app.listen(PORT, (error) => {
  if (error) throw error;
  console.log(`Server running on http://localhost:${PORT}`);
});
