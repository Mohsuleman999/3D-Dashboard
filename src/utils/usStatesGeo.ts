import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import usStatesTopology from 'us-atlas/states-10m.json';

export interface UsStateProperties {
  name: string;
  abbr: string;
  labelCoords: [number, number];
}

export type UsStateFeature = Feature<Geometry, UsStateProperties>;
export type UsStatesFeatureCollection = FeatureCollection<Geometry, UsStateProperties>;

export const STATE_NAME_TO_ABBR: Record<string, string> = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
};

// Visually tuned geographic anchor coordinates [lon, lat] for 2-letter state labels
export const STATE_LABEL_COORDS: Record<string, [number, number]> = {
  Alabama: [-86.8, 32.8],
  Alaska: [-152.2, 64.4],
  Arizona: [-111.7, 34.3],
  Arkansas: [-92.4, 34.9],
  California: [-119.7, 36.8],
  Colorado: [-105.5, 39.0],
  Connecticut: [-72.7, 41.6],
  Delaware: [-75.5, 39.0],
  Florida: [-81.6, 28.4],
  Georgia: [-83.4, 32.7],
  Hawaii: [-156.3, 20.6],
  Idaho: [-114.5, 44.3],
  Illinois: [-89.2, 40.0],
  Indiana: [-86.3, 39.9],
  Iowa: [-93.5, 42.0],
  Kansas: [-98.4, 38.5],
  Kentucky: [-85.3, 37.5],
  Louisiana: [-92.0, 31.0],
  Maine: [-69.2, 45.3],
  Maryland: [-76.8, 39.1],
  Massachusetts: [-71.8, 42.3],
  Michigan: [-84.8, 44.3],
  Minnesota: [-94.3, 46.3],
  Mississippi: [-89.7, 32.7],
  Missouri: [-92.5, 38.4],
  Montana: [-109.6, 47.0],
  Nebraska: [-99.8, 41.5],
  Nevada: [-116.6, 39.3],
  'New Hampshire': [-71.6, 43.7],
  'New Jersey': [-74.6, 40.1],
  'New Mexico': [-106.1, 34.4],
  'New York': [-75.5, 42.9],
  'North Carolina': [-79.4, 35.6],
  'North Dakota': [-100.5, 47.5],
  Ohio: [-82.8, 40.3],
  Oklahoma: [-97.5, 35.5],
  Oregon: [-120.6, 43.9],
  Pennsylvania: [-77.8, 40.9],
  'Rhode Island': [-71.5, 41.7],
  'South Carolina': [-80.9, 33.9],
  'South Dakota': [-100.2, 44.4],
  Tennessee: [-86.3, 35.8],
  Texas: [-99.3, 31.5],
  Utah: [-111.7, 39.3],
  Vermont: [-72.6, 44.0],
  Virginia: [-78.8, 37.5],
  Washington: [-120.5, 47.4],
  'West Virginia': [-80.6, 38.6],
  Wisconsin: [-89.8, 44.6],
  Wyoming: [-107.5, 43.0],
};

export const ALL_STATE_NAMES = Object.keys(STATE_NAME_TO_ABBR).sort();

/**
 * Normalizes Alaska's Aleutian Island coordinates that cross the 180th meridian
 * (stored as positive longitudes +172..+179 in TIGER/us-atlas) to continuous
 * negative longitudes (-188..-181) so Web Mercator polygons and 3D extrusions
 * do not stretch across the globe.
 */
function normalizeAntimeridianCoords(coords: unknown): unknown {
  if (!Array.isArray(coords)) return coords;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lon = coords[0] > 0 ? coords[0] - 360 : coords[0];
    return [lon, coords[1]];
  }
  return coords.map(normalizeAntimeridianCoords);
}

let cachedStatesGeoJson: UsStatesFeatureCollection | null = null;

export function getUsStatesGeoJson(): UsStatesFeatureCollection {
  if (cachedStatesGeoJson) return cachedStatesGeoJson;

  const topology = usStatesTopology as unknown as Topology<{
    states: GeometryCollection<{ name: string }>;
  }>;

  const rawFc = feature(topology, topology.objects.states);

  const features: UsStateFeature[] = [];

  for (const f of rawFc.features) {
    const name = f.properties?.name;
    if (!name || !(name in STATE_NAME_TO_ABBR)) continue;

    let geometry = f.geometry;
    if (name === 'Alaska' && 'coordinates' in geometry) {
      geometry = {
        ...geometry,
        coordinates: normalizeAntimeridianCoords(geometry.coordinates),
      } as Geometry;
    }

    features.push({
      type: 'Feature',
      id: f.id ?? name,
      geometry,
      properties: {
        name,
        abbr: STATE_NAME_TO_ABBR[name],
        labelCoords: STATE_LABEL_COORDS[name],
      },
    });
  }

  cachedStatesGeoJson = {
    type: 'FeatureCollection',
    features,
  };
  return cachedStatesGeoJson;
}
