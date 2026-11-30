// The weather at the map's centre from Open-Meteo (CC BY 4.0, which asks for the credit shown in the footer).
'use strict';
const {Layer} = require('./LayerManager');
const Gpx = require('../Gpx');

const CODES = [
  [[0], '☀', 'clear'], [[1, 2], '⛅', 'partly cloudy'], [[3], '☁', 'cloudy'], [[45, 48], '≋', 'fog'],
  [[51, 53, 55, 56, 57], '☂', 'drizzle'], [[61, 63, 65, 66, 67, 80, 81, 82], '☔', 'rain'],
  [[71, 73, 75, 77, 85, 86], '❄', 'snow'], [[95, 96, 99], '⚡', 'thunderstorm'],
];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

class Weather extends Layer {
  constructor() {
    super('weather', 'weather', {every: 1200});
    this.now = null;
  }

  // Asks again when the view moved 25 km
  viewChanged() {
    const view = this.manager.view;
    if (!view || (this.lastAsk && Date.now() - this.lastAsk < 10000)) return;
    // the layer may start before the first view
    if (!this.at || Gpx.length([this.at, view.center]) > 25) this._refreshSoon(1);
  }

  // Fetches the current weather at the map's centre
  async refresh() {
    const view = this.manager.view;
    if (!view) return;
    const {lat, lon} = view.center;
    this.lastAsk = Date.now();
    // (now, the next 24 hours and the next 7 days: a few KB)
    const data = await this.manager.fetchJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation,cloud_cover' +
      '&hourly=temperature_2m,precipitation_probability,weather_code&forecast_hours=25' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,sunrise,sunset&forecast_days=7&timezone=auto');
    this.now = Weather.read(data);
    this.at = {lat, lon};
    this.updated = Date.now();
    this.status = 'live';
  }

  // Open-Meteo's answer to {temp, code, symbol, words, wind, from, rain, feels, humidity, gusts, clouds,
  // hours: [{time, temp, symbol, chance}], today: {high, low, chance, sunrise, sunset},
  // days: [{date (YYYY-MM-DD), symbol, words, high, low, chance, rain (mm), wind (km/h)}] (today first)}
  static read(data) {
    const c = (data && data.current) || {};
    const kindOf = (code) => CODES.find(([codes]) => codes.includes(code)) || [[], '·', 'unknown'];
    const kind = kindOf(c.weather_code);
    const h = (data && data.hourly) || {};
    const d = (data && data.daily) || {};
    const first = (list) => (Array.isArray(list) ? list[0] : undefined);
    return {
      temp: c.temperature_2m, code: c.weather_code, symbol: kind[1], words: kind[2],
      wind: c.wind_speed_10m, from: Number.isFinite(c.wind_direction_10m) ? COMPASS[Math.round(c.wind_direction_10m / 45) % 8] : '',
      rain: c.precipitation, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, gusts: c.wind_gusts_10m, clouds: c.cloud_cover,
      hours: (Array.isArray(h.time) ? h.time : []).map((time, i) => ({
        time: String(time).slice(11, 16), temp: (h.temperature_2m || [])[i], symbol: kindOf((h.weather_code || [])[i])[1], chance: (h.precipitation_probability || [])[i],
      })),
      today: {high: first(d.temperature_2m_max), low: first(d.temperature_2m_min), chance: first(d.precipitation_probability_max),
        sunrise: String(first(d.sunrise) || '').slice(11, 16), sunset: String(first(d.sunset) || '').slice(11, 16)},
      days: (Array.isArray(d.time) ? d.time : []).map((date, i) => {
        const day = kindOf((d.weather_code || [])[i]);
        return {date: String(date).slice(0, 10), symbol: day[1], words: day[2], high: (d.temperature_2m_max || [])[i], low: (d.temperature_2m_min || [])[i],
          chance: (d.precipitation_probability_max || [])[i], rain: (d.precipitation_sum || [])[i], wind: (d.wind_speed_10m_max || [])[i]};
      }),
    };
  }

  // The full report: now, the next hours and today
  details() {
    if (!this.now) return [['', this.footer()]];
    const w = this.now;
    const deg = (t) => (Number.isFinite(t) ? `${Math.round(t)}°C` : '?');
    const rows = [['Now', `${w.symbol} ${deg(w.temp)}, ${w.words}${Number.isFinite(w.feels) ? ` (feels like ${deg(w.feels)})` : ''}`]];
    if (Number.isFinite(w.wind)) rows.push(['Wind', `${Math.round(w.wind)} km/h from the ${w.from}${Number.isFinite(w.gusts) ? `, gusts ${Math.round(w.gusts)} km/h` : ''}`]);
    if (Number.isFinite(w.humidity)) rows.push(['Humidity', `${Math.round(w.humidity)}%`]);
    if (Number.isFinite(w.clouds)) rows.push(['Clouds', `${Math.round(w.clouds)}% of the sky`]);
    if (Number.isFinite(w.rain)) rows.push(['Rain now', `${w.rain} mm`]);
    const t = w.today || {};
    if (Number.isFinite(t.high)) rows.push(['Today', `${deg(t.low)} to ${deg(t.high)}${Number.isFinite(t.chance) ? `, ${t.chance}% chance of rain` : ''}`]);
    if (t.sunrise) rows.push(['Sun', `rises ${t.sunrise}, sets ${t.sunset} (local time)`]);
    if (w.hours && w.hours.length) rows.push(['Next hours', w.hours.slice(1, 7).map((x) => `${x.time} ${x.symbol} ${deg(x.temp)}${Number.isFinite(x.chance) && x.chance >= 20 ? ` ${x.chance}%☔` : ''}`).join(' · ')]);
    for (const day of (w.days || []).slice(1)) {
      rows.push([Weather.dayName(day.date), `${day.symbol} ${day.words}, ${deg(day.low)} to ${deg(day.high)}${Number.isFinite(day.chance) && day.chance >= 20 ? `, ${day.chance}% chance of rain` : ''}`]);
    }
    const old = this.age();
    rows.push(['', `${old ? `This report is ${old}. ` : ''}Weather data by Open-Meteo.com`]);
    return rows;
  }

  // "Mon", "Tue"... for a date YYYY-MM-DD (the place's own day)
  static dayName(date) {
    const day = new Date(`${date}T12:00:00Z`).getUTCDay();
    return Number.isFinite(day) ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day] : date;
  }

  // The footer text: the weather now
  footer() {
    if (!this.now) return `weather: ${this.status}`;
    const w = this.now;
    const old = this.age();
    const temp = Number.isFinite(w.temp) ? ` ${Math.round(w.temp)}°C` : '';
    const wind = Number.isFinite(w.wind) ? `, wind ${Math.round(w.wind)} km/h ${w.from}` : '';
    return `${w.symbol}${temp} ${w.words}${wind}${old ? ` (${old})` : ''} - Weather data by Open-Meteo.com`;
  }
}

module.exports = Weather;
