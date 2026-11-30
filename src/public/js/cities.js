// Coordinates for the cities in the data. The database stores city names,
// not coordinates, so the map looks them up here. Longitudes in the
// Americas are shifted by +360 so the map is centred on the Pacific and
// routes from Asia to Canada cross the ocean instead of the whole world.
const CITY = {
  // Canada
  Toronto: [43.65, -79.38], Ottawa: [45.42, -75.70], London: [42.98, -81.25], Mississauga: [43.59, -79.64],
  Hamilton: [43.26, -79.87], Montreal: [45.50, -73.57], 'Quebec City': [46.81, -71.21], Laval: [45.61, -73.71],
  Vancouver: [49.28, -123.12], Surrey: [49.19, -122.85], Victoria: [48.43, -123.37], Calgary: [51.05, -114.07],
  Edmonton: [53.55, -113.49], Winnipeg: [49.90, -97.14], Regina: [50.45, -104.61], Saskatoon: [52.13, -106.67],
  Halifax: [44.65, -63.57],
  // factories abroad
  Shenzhen: [22.54, 114.06], Dongguan: [23.02, 113.75], Ningbo: [29.87, 121.54], Suzhou: [31.30, 120.59],
  'Ho Chi Minh City': [10.82, 106.63], Hanoi: [21.03, 105.85], Taichung: [24.15, 120.67],
  Dhaka: [23.81, 90.41], Chennai: [13.08, 80.27],
  Monterrey: [25.69, -100.32], Tijuana: [32.51, -117.04], Detroit: [42.33, -83.05], Charlotte: [35.23, -80.84],
};

// Used for a typed-in address in a city we do not know.
const PROVINCE = {
  ON: [44.5, -79.5], QC: [46.8, -71.5], BC: [49.5, -123.0], AB: [52.0, -114.0], MB: [49.9, -97.5],
  SK: [51.0, -105.5], NS: [44.8, -63.5], NB: [46.0, -66.0], NL: [47.6, -52.7], PE: [46.3, -63.1],
  YT: [60.7, -135.0], NT: [62.4, -114.4], NU: [63.7, -68.5],
};

const shift = ([lat, lng]) => [lat, lng < -30 ? lng + 360 : lng];

// Several facilities share a city: spread them a little so all are visible.
export function place({ city, province, id }) {
  const base = CITY[city] || PROVINCE[province] || PROVINCE.ON;
  const [lat, lng] = shift(base);
  if (!id) return [lat, lng];
  const angle = (id * 137.5 * Math.PI) / 180;
  const r = 0.06 + (id % 4) * 0.035;
  return [lat + r * Math.sin(angle), lng + r * Math.cos(angle)];
}

export function knownCity(city) {
  return Boolean(CITY[city]);
}
