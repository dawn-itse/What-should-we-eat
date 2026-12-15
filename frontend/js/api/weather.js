import { emitServiceTrace, requestData } from './http.js';

export async function fetchWeather({ latitude, longitude }, signal) {
  const path = '/api/v1/context/morning-greeting';
  const query = new URLSearchParams({ q: `${latitude},${longitude}` });
  const result = await requestData('context-weather-service', `${path}?${query}`, { signal });
  if (result.ok) emitServiceTrace('context-weather-service', `GET ${path}`, `${result.data.temp}°C · ${result.data.condition}`);
  return result;
}
