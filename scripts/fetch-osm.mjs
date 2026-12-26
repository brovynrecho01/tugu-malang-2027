import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CENTER_LAT = -7.9771;
const CENTER_LON = 112.6340;
const RADIUS_METERS = 750;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const COS_LAT0 = Math.cos((CENTER_LAT * Math.PI) / 180);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.resolve(__dirname, '../public/data/malang-tugu.json');

/**
 * Equirectangular projection centered at Alun-Alun Tugu Malang.
 * x = (lon - lon0) * 111320 * cos(lat0)
 * z = -(lat - lat0) * 110540
 */
function projectToLocalMeters(lat, lon) {
  const x = (lon - CENTER_LON) * 111320 * COS_LAT0;
  const z = -(lat - CENTER_LAT) * 110540;
  return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
}

/**
 * Extract building height in meters from OSM `height` or `building:levels` tags.
 * Falls back to a random height between 6m and 14m.
 */
function parseBuildingHeight(tags) {
  if (tags.height) {
    const normalized = String(tags.height).trim().replace(',', '.');
    const match = normalized.match(/^([\d.]+)\s*(m|ft|')?/i);
    if (match) {
      const value = Number.parseFloat(match[1]);
      if (Number.isFinite(value) && value > 0) {
        const unit = (match[2] || 'm').toLowerCase();
        const meters = unit === 'ft' || unit === "'" ? value * 0.3048 : value;
        return Math.round(meters * 10) / 10;
      }
    }
  }

  if (tags['building:levels']) {
    const levels = Number.parseFloat(String(tags['building:levels']).replace(',', '.'));
    if (Number.isFinite(levels) && levels > 0) {
      return Math.round(levels * 3.5 * 10) / 10;
    }
  }

  return Math.round((6 + Math.random() * 8) * 10) / 10;
}

function buildOverpassQuery() {
  return `[out:json][timeout:90];
(
  way["building"](around:${RADIUS_METERS},${CENTER_LAT},${CENTER_LON});
  way["highway"](around:${RADIUS_METERS},${CENTER_LAT},${CENTER_LON});
  way["leisure"="park"](around:${RADIUS_METERS},${CENTER_LAT},${CENTER_LON});
  way["landuse"="grass"](around:${RADIUS_METERS},${CENTER_LAT},${CENTER_LON});
  way["natural"="water"](around:${RADIUS_METERS},${CENTER_LAT},${CENTER_LON});
);
out body;
>;
out skel qt;`;
}

async function fetchOverpassData(query) {
  let lastError = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying Overpass API: ${endpoint}`);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'tugu-malang-2027/0.1.0 (Three.js urban scene builder)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(65000),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      if (!data || !Array.isArray(data.elements)) {
        throw new Error('Unexpected Overpass response structure');
      }

      return data;
    } catch (err) {
      lastError = err;
      console.warn(`Failed on ${endpoint}: ${err.message}`);
    }
  }

  throw new Error(`All Overpass API endpoints failed. Last error: ${lastError?.message}`);
}

function stripClosingPoint(points) {
  if (points.length > 3) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) {
      return points.slice(0, -1);
    }
  }
  return points;
}

async function main() {
  const query = buildOverpassQuery();
  const raw = await fetchOverpassData(query);

  // Index all OSM nodes into projected [x, z] local meter coordinates
  const nodeCoords = new Map();
  for (const el of raw.elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodeCoords.set(el.id, projectToLocalMeters(el.lat, el.lon));
    }
  }

  const buildings = [];
  const roads = [];
  const parks = [];
  const water = [];

  for (const el of raw.elements) {
    if (el.type !== 'way' || !el.tags || !Array.isArray(el.nodes)) {
      continue;
    }

    const points = [];
    for (const nodeId of el.nodes) {
      const coord = nodeCoords.get(nodeId);
      if (coord) {
        points.push(coord);
      }
    }

    if (points.length < 2) {
      continue;
    }

    const tags = el.tags;

    if (tags.building) {
      const polygon = stripClosingPoint(points);
      if (polygon.length >= 3) {
        const entry = {
          id: el.id,
          type: tags.building,
          height: parseBuildingHeight(tags),
          points: polygon,
        };
        if (tags.name) entry.name = tags.name;
        buildings.push(entry);
      }
      continue;
    }

    if (tags.highway) {
      const entry = {
        id: el.id,
        type: tags.highway,
        points,
      };
      if (tags.name) entry.name = tags.name;
      if (tags.lanes) {
        const lanes = Number.parseInt(tags.lanes, 10);
        if (Number.isFinite(lanes) && lanes > 0) entry.lanes = lanes;
      }
      if (tags.oneway === 'yes') entry.oneway = true;
      roads.push(entry);
      continue;
    }

    if (tags.natural === 'water') {
      const polygon = stripClosingPoint(points);
      if (polygon.length >= 3) {
        const entry = {
          id: el.id,
          type: tags.water || 'water',
          points: polygon,
        };
        if (tags.name) entry.name = tags.name;
        water.push(entry);
      }
      continue;
    }

    if (tags.leisure === 'park' || tags.landuse === 'grass') {
      const polygon = stripClosingPoint(points);
      if (polygon.length >= 3) {
        const entry = {
          id: el.id,
          type: tags.leisure === 'park' ? 'park' : 'grass',
          points: polygon,
        };
        if (tags.name) entry.name = tags.name;
        parks.push(entry);
      }
    }
  }

  const output = {
    meta: {
      center: { lat: CENTER_LAT, lon: CENTER_LON },
      radius: RADIUS_METERS,
      projection: 'equirectangular',
      generatedAt: new Date().toISOString(),
    },
    buildings,
    roads,
    parks,
    water,
  };

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  const minified = JSON.stringify(output);
  await writeFile(OUTPUT_PATH, minified, 'utf8');

  const sizeKb = (Buffer.byteLength(minified, 'utf8') / 1024).toFixed(1);
  console.log(`Saved ${OUTPUT_PATH} (${sizeKb} KB)`);
  console.log(
    `Counts -> buildings: ${buildings.length}, roads: ${roads.length}, parks: ${parks.length}, water: ${water.length}`
  );
}

main().catch((err) => {
  console.error('OSM fetch failed:', err);
  process.exitCode = 1;
});
