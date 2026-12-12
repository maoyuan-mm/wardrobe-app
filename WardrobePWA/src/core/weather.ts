/**
 * 天气服务：Open-Meteo。
 *
 * 完全免费、无需 API key。响应结构已实测核对。
 */

import type { WeatherContext } from './types.js';

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

export interface WeatherLocation {
  latitude: number;
  longitude: number;
  name: string;
}

/** 反查城市名（Open-Meteo 的地理编码接口，同样免费）。 */
export async function geocode(query: string): Promise<WeatherLocation | null> {
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=zh`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const first = data.results?.[0];
    if (!first) return null;
    return {
      latitude: first.latitude,
      longitude: first.longitude,
      name: first.name,
    };
  } catch {
    return null;
  }
}

/** 用浏览器定位获取坐标。失败时回退到默认城市。 */
export async function getCurrentPosition(): Promise<{
  latitude: number; longitude: number; name: string;
}> {
  const fallback = { latitude: 30.2741, longitude: 120.1551, name: '杭州' };

  if (!navigator.geolocation) return fallback;

  return await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), 6000);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        clearTimeout(timer);
        const { latitude, longitude } = pos.coords;
        const loc = await geocode(`${latitude.toFixed(2)},${longitude.toFixed(2)}`);
        resolve({
          latitude, longitude,
          name: loc?.name ?? '当前位置',
        });
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
      { timeout: 5000, maximumAge: 600_000 },
    );
  });
}

/** 拉取当前天气。 */
export async function fetchWeather(
  latitude: number, longitude: number, locationName = '',
): Promise<WeatherContext> {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: [
      'temperature_2m', 'apparent_temperature', 'relative_humidity_2m',
      'precipitation', 'weather_code', 'wind_speed_10m', 'wind_gusts_10m',
    ].join(','),
    daily: [
      'apparent_temperature_max', 'precipitation_sum',
      'precipitation_probability_max', 'uv_index_max',
    ].join(','),
    wind_speed_unit: 'ms',
    timezone: 'auto',
    forecast_days: '1',
  });

  const res = await fetch(`${ENDPOINT}?${params}`);
  if (!res.ok) throw new Error(`天气服务返回 ${res.status}`);
  const data = await res.json();

  const current = data.current ?? {};
  const daily = data.daily ?? {};

  return {
    apparentTemp: current.apparent_temperature ?? 18,
    airTemp: current.temperature_2m ?? 18,
    humidity: current.relative_humidity_2m ?? 50,
    precipitation: current.precipitation ?? 0,
    precipitationProbability: daily.precipitation_probability_max?.[0] ?? 0,
    weatherCode: current.weather_code ?? 0,
    windSpeed: current.wind_speed_10m ?? 0,
    windGusts: current.wind_gusts_10m ?? 0,
    uvIndex: daily.uv_index_max?.[0] ?? 0,
    locationName,
    timestamp: Date.now(),
  };
}

/** WMO 天气代码的中文描述。 */
export function weatherDescription(code: number): string {
  switch (code) {
    case 0: return '晴';
    case 1: return '晴间多云';
    case 2: return '多云';
    case 3: return '阴';
    case 45: case 48: return '有雾';
    case 51: case 53: case 55: return '毛毛雨';
    case 56: case 57: return '冻雨';
    case 61: case 63: case 65: return '雨';
    case 66: case 67: return '冻雨';
    case 71: case 73: case 75: return '雪';
    case 77: return '雪粒';
    case 80: case 81: case 82: return '阵雨';
    case 85: case 86: return '阵雪';
    case 95: return '雷阵雨';
    case 96: case 99: return '雷阵雨伴冰雹';
    default: return '未知';
  }
}
