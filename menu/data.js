/** menu/data.js — static menu data: the GFC race calendar + weather presets (extracted from main.js). */

export const GFC_CALENDAR = [
  { id: 'melbourne', name: 'Melbourne Race', country: 'Australia', circuit: 'Melbourne Circuit', file: './circuits/melbourne.geojson', round: 1, length: '5.278 km', trackType: 'permanent' },
  { id: 'shanghai', name: 'Shanghai Race', country: 'China', circuit: 'Shanghai Circuit', file: './circuits/shanghai.geojson', round: 2, length: '5.451 km', trackType: 'permanent' },
  { id: 'suzuka', name: 'Suzuka Race', country: 'Japan', circuit: 'Suzuka Circuit', file: './circuits/suzuka.geojson', round: 3, length: '5.807 km', trackType: 'permanent' },
  { id: 'bahrain', name: 'Bahrain Race', country: 'Bahrain', circuit: 'Bahrain Circuit', file: './circuits/bahrain.geojson', round: 4, length: '5.412 km', trackType: 'permanent' },
  { id: 'jeddah', name: 'Jeddah Race', country: 'Saudi Arabia', circuit: 'Jeddah Circuit', file: './circuits/jeddah.geojson', round: 5, length: '6.174 km', trackType: 'street' },
  { id: 'miami', name: 'Miami Race', country: 'USA', circuit: 'Miami Circuit', file: './circuits/miami.geojson', round: 6, length: '5.412 km', trackType: 'street', legalityPolicy: { rejectAllWheelsOut: true, allowWheelsOffCount: 2 } },
  { id: 'imola', name: 'Imola Race', country: 'Italy', circuit: 'Imola Circuit', file: './circuits/imola.geojson', round: 7, length: '4.909 km', trackType: 'permanent' },
  { id: 'monaco', name: 'Monaco Race', country: 'Monaco', circuit: 'Monaco Circuit', file: './circuits/monaco.geojson', round: 8, length: '3.337 km', trackType: 'street' },
  { id: 'montreal', name: 'Montreal Race', country: 'Canada', circuit: 'Montreal Circuit', file: './circuits/montreal.geojson', round: 9, length: '4.361 km', trackType: 'permanent' },
  { id: 'barcelona', name: 'Barcelona Race', country: 'Spain', circuit: 'Barcelona Circuit', file: './circuits/barcelona.geojson', round: 10, length: '4.675 km', trackType: 'permanent' },
  { id: 'spielberg', name: 'Spielberg Race', country: 'Austria', circuit: 'Spielberg Circuit', file: './circuits/spielberg.geojson', round: 11, length: '4.318 km', trackType: 'permanent' },
  { id: 'silverstone', name: 'Silverstone Race', country: 'Great Britain', circuit: 'Silverstone Circuit', file: './circuits/silverstone.geojson', round: 12, length: '5.891 km', trackType: 'permanent' },
  { id: 'spa', name: 'Spa Race', country: 'Belgium', circuit: 'Spa Circuit', file: './circuits/spa.geojson', round: 13, length: '7.004 km', trackType: 'permanent' },
  { id: 'budapest', name: 'Budapest Race', country: 'Hungary', circuit: 'Budapest Circuit', file: './circuits/budapest.geojson', round: 14, length: '4.381 km', trackType: 'permanent' },
  { id: 'zandvoort', name: 'Zandvoort Race', country: 'Netherlands', circuit: 'Zandvoort Circuit', file: './circuits/zandvoort.geojson', round: 15, length: '4.259 km', trackType: 'permanent' },
  { id: 'monza', name: 'Monza Race', country: 'Italy', circuit: 'Monza Circuit', file: './circuits/monza.geojson', round: 16, length: '5.793 km', trackType: 'permanent' },
  { id: 'baku', name: 'Baku Race', country: 'Azerbaijan', circuit: 'Baku Circuit', file: './circuits/baku.geojson', round: 17, length: '6.003 km', trackType: 'street' },
  { id: 'singapore', name: 'Singapore Race', country: 'Singapore', circuit: 'Singapore Circuit', file: './circuits/singapore.geojson', round: 18, length: '4.940 km', trackType: 'street' },
  { id: 'austin', name: 'Austin Race', country: 'USA', circuit: 'Austin Circuit', file: './circuits/austin.geojson', round: 19, length: '5.513 km', trackType: 'permanent' },
  { id: 'mexico', name: 'Mexico City Race', country: 'Mexico', circuit: 'Mexico City Circuit', file: './circuits/mexico.geojson', round: 20, length: '4.304 km', trackType: 'permanent' },
  { id: 'saopaulo', name: 'São Paulo Race', country: 'Brazil', circuit: 'São Paulo Circuit', file: './circuits/saopaulo.geojson', round: 21, length: '4.309 km', trackType: 'permanent' },
  { id: 'vegas', name: 'Las Vegas Race', country: 'USA', circuit: 'Las Vegas Circuit', file: './circuits/vegas.geojson', round: 22, length: '6.201 km', trackType: 'street' },
  { id: 'lusail', name: 'Lusail Race', country: 'Qatar', circuit: 'Lusail Circuit', file: './circuits/lusail.geojson', round: 23, length: '5.419 km', trackType: 'permanent' },
  { id: 'yasmarina', name: 'Abu Dhabi Race', country: 'UAE', circuit: 'Abu Dhabi Circuit', file: './circuits/yasmarina.geojson', round: 24, length: '5.281 km', trackType: 'permanent' },
];

export const WEATHER_PRESETS = {
  clear: {
    name: 'Clear',
    description: 'Dry conditions, sunny',
    initialWetness: 0.0,
    rainIntensity: 0,
    trackTemp: 35,
    ambientTemp: 25,
    windSpeed: 5,
    windDirection: 0,
    dynamic: false
  },
  light_cloud: {
    name: 'Light Cloud',
    description: 'Overcast but dry',
    initialWetness: 0.0,
    rainIntensity: 0,
    trackTemp: 28,
    ambientTemp: 20,
    windSpeed: 8,
    windDirection: 45,
    dynamic: false
  },
  light_rain: {
    name: 'Light Rain',
    description: 'Damp track, inters recommended',
    initialWetness: 0.4,
    rainIntensity: 2,
    trackTemp: 22,
    ambientTemp: 18,
    windSpeed: 12,
    windDirection: 90,
    dynamic: false
  },
  heavy_rain: {
    name: 'Heavy Rain',
    description: 'Wet track, full wets required',
    initialWetness: 0.85,
    rainIntensity: 8,
    trackTemp: 19,
    ambientTemp: 16,
    windSpeed: 15,
    windDirection: 120,
    dynamic: false
  },
  dynamic: {
    name: 'Dynamic',
    description: 'Changing conditions, unpredictable',
    initialWetness: 0.0,
    rainIntensity: 0,
    trackTemp: 30,
    ambientTemp: 22,
    windSpeed: 10,
    windDirection: 0,
    dynamic: true,
    forecast: [
      { time: 0, wetness: 0.0, rain: 0, temp: 30 },
      { time: 300, wetness: 0.3, rain: 3, temp: 24 },
      { time: 600, wetness: 0.7, rain: 6, temp: 21 },
      { time: 900, wetness: 0.4, rain: 1, temp: 23 },
      { time: 1200, wetness: 0.1, rain: 0, temp: 26 }
    ]
  }
};
