import { useState, useEffect, useCallback } from 'react'

const KMGJ_LAT = 41.51
const KMGJ_LON = -74.26
const FIELD_ELEV = 364 // feet

// ── Helpers ──

function parseMetar(raw) {
  if (!raw) return null
  const m = {}
  m.raw = raw.rawOb || raw.rawText || ''
  m.temp = raw.temp ?? null
  m.dewpoint = raw.dewp ?? raw.dewpoint ?? null
  m.windDir = raw.wdir ?? null
  m.windSpeed = raw.wspd ?? raw.windSpeed ?? null
  m.windGust = raw.wgst ?? raw.windGust ?? null
  m.visibility = raw.visib ?? raw.visibility ?? null
  m.altimeter = raw.altim ?? raw.altimeter ?? null
  m.obsTime = raw.reportTime ?? raw.obsTime ?? null

  // Clouds
  m.clouds = raw.clouds || []
  m.ceiling = null
  for (const c of m.clouds) {
    if (c.cover === 'BKN' || c.cover === 'OVC') {
      m.ceiling = c.base ?? c.alt ?? null
      break
    }
  }

  // Flight category
  m.flightCategory = raw.fltcat || computeFlightCategory(m.ceiling, m.visibility)

  return m
}

function computeFlightCategory(ceiling, vis) {
  if ((ceiling !== null && ceiling < 500) || (vis !== null && vis < 1)) return 'LIFR'
  if ((ceiling !== null && ceiling < 1000) || (vis !== null && vis < 3)) return 'IFR'
  if ((ceiling !== null && ceiling < 3000) || (vis !== null && vis < 5)) return 'MVFR'
  return 'VFR'
}

function flightCategoryDescription(cat) {
  const map = {
    VFR: 'Visual Flight Rules',
    MVFR: 'Marginal VFR',
    IFR: 'Instrument Flight Rules',
    LIFR: 'Low IFR'
  }
  return map[cat] || cat
}

function calcDensityAltitude(tempC, altimeterInHg, fieldElev) {
  if (tempC == null || altimeterInHg == null) return null
  const pressureAlt = fieldElev + (29.92 - altimeterInHg) * 1000
  const isaTemp = 15 - (fieldElev / 1000) * 2
  const da = pressureAlt + 120 * (tempC - isaTemp)
  return Math.round(da)
}

function windString(dir, spd, gust) {
  if (dir == null && spd == null) return 'Calm'
  let s = ''
  if (dir === 0 && spd === 0) return 'Calm'
  s += `${String(dir).padStart(3, '0')}° at ${spd} kt`
  if (gust) s += ` G${gust}`
  return s
}

function cloudString(clouds) {
  if (!clouds || clouds.length === 0) return 'Clear'
  return clouds.map(c => {
    const cover = c.cover || '???'
    const base = c.base ?? c.alt ?? '???'
    return `${cover} ${base} ft`
  }).join(', ')
}

function formatZulu(isoStr) {
  if (!isoStr) return '—'
  const d = new Date(isoStr)
  return d.toISOString().replace('T', ' ').slice(0, 16) + 'Z'
}

function formatLocalTime(isoStr) {
  if (!isoStr) return '—'
  const d = new Date(isoStr)
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'America/New_York' })
}

function goNoGo(metar) {
  if (!metar) return { status: 'unknown', reasons: ['No METAR data'] }
  const reasons = []
  let status = 'go'

  if (metar.ceiling !== null && metar.ceiling < 1000) {
    status = 'nogo'
    reasons.push(`Ceiling ${metar.ceiling} ft (min 1000 ft)`)
  } else if (metar.ceiling !== null && metar.ceiling < 2000) {
    if (status !== 'nogo') status = 'caution'
    reasons.push(`Ceiling ${metar.ceiling} ft — marginal`)
  }

  if (metar.visibility !== null && metar.visibility < 3) {
    status = 'nogo'
    reasons.push(`Visibility ${metar.visibility} SM (min 3 SM)`)
  } else if (metar.visibility !== null && metar.visibility < 5) {
    if (status !== 'nogo') status = 'caution'
    reasons.push(`Visibility ${metar.visibility} SM — marginal`)
  }

  if (metar.windGust && metar.windGust > 25) {
    status = 'nogo'
    reasons.push(`Gusts ${metar.windGust} kt (max 25 kt)`)
  } else if (metar.windSpeed && metar.windSpeed > 20) {
    if (status !== 'nogo') status = 'caution'
    reasons.push(`Wind ${metar.windSpeed} kt — strong`)
  }

  if (metar.windGust && metar.windGust > 15 && status !== 'nogo') {
    status = 'caution'
    reasons.push(`Gusty winds: G${metar.windGust} kt`)
  }

  if (status === 'go') reasons.push('All minimums met for VFR training')

  return { status, reasons }
}

// ── Sunrise/Sunset calc (basic algorithm) ──

function calcSunTimes(lat, lon, date) {
  const rad = Math.PI / 180
  const dayOfYear = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 86400000)
  const zenith = 90.833

  const lngHour = lon / 15
  const tRise = dayOfYear + (6 - lngHour) / 24
  const tSet = dayOfYear + (18 - lngHour) / 24

  function calc(t) {
    const M = 0.9856 * t - 3.289
    let L = M + 1.916 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 282.634
    L = ((L % 360) + 360) % 360
    let RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad
    RA = ((RA % 360) + 360) % 360
    const Lq = Math.floor(L / 90) * 90
    const RAq = Math.floor(RA / 90) * 90
    RA = (RA + (Lq - RAq)) / 15
    const sinDec = 0.39782 * Math.sin(L * rad)
    const cosDec = Math.cos(Math.asin(sinDec))
    const cosH = (Math.cos(zenith * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad))
    return { RA, cosH, cosDec, sinDec }
  }

  const rise = calc(tRise)
  const setCalc = calc(tSet)

  if (rise.cosH > 1 || rise.cosH < -1) return null

  const Hrise = (360 - Math.acos(rise.cosH) / rad) / 15
  const Hset = Math.acos(setCalc.cosH) / rad / 15

  const Trise = Hrise + rise.RA - 0.06571 * tRise - 6.622
  const Tset = Hset + setCalc.RA - 0.06571 * tSet - 6.622

  let UTrise = ((Trise - lngHour) % 24 + 24) % 24
  let UTset = ((Tset - lngHour) % 24 + 24) % 24

  const riseDate = new Date(date)
  riseDate.setUTCHours(Math.floor(UTrise), Math.round((UTrise % 1) * 60), 0, 0)
  const setDate = new Date(date)
  setDate.setUTCHours(Math.floor(UTset), Math.round((UTset % 1) * 60), 0, 0)

  return { sunrise: riseDate, sunset: setDate }
}

// ── TAF decoder ──

function decodeTafPeriods(taf) {
  if (!taf) return []
  // Use the fcsts array from AWC JSON
  const fcsts = taf.fcsts || []
  return fcsts.map(f => {
    const period = {
      type: f.fcstType || 'FM',
      timeFrom: f.timeFrom,
      timeTo: f.timeTo,
      wind: windString(f.wdir, f.wspd, f.wgst),
      visibility: f.visib != null ? `${f.visib} SM` : '—',
      clouds: (f.clouds || []).map(c => `${c.cover} ${c.base || ''}ft`).join(', ') || 'SKC',
    }
    return period
  })
}

// ── Winds Aloft decoder ──

function parseWindsAloft(text) {
  if (!text) return []
  // The text format from aviationweather.gov/api/data/windtemp
  const lines = text.trim().split('\n')
  const results = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('FT') || trimmed.startsWith('VALID') || trimmed.startsWith('DATA') || trimmed.startsWith('FB')) continue
    // Look for station lines like "EWR  2012 2018+11 2030+06 2142+00 ..."
    const parts = trimmed.split(/\s+/)
    if (parts.length < 3) continue
    const station = parts[0]
    if (station.length !== 3) continue
    results.push({ station, data: parts.slice(1) })
  }
  return results
}

function decodeWindTemp(code) {
  if (!code || code === '9900') return { dir: 'Light & Variable', speed: 0, temp: null }
  if (code.length < 4) return { dir: '—', speed: '—', temp: null }

  let dir = parseInt(code.substring(0, 2)) * 10
  let speed = parseInt(code.substring(2, 4))
  let temp = null

  if (code.length >= 6) {
    const tempStr = code.substring(4)
    temp = parseInt(tempStr)
  }

  // Handle wind > 100kt encoding (dir += 50, speed += 100)
  if (dir > 360) {
    dir -= 500
    speed += 100
  }

  return {
    dir: dir === 990 ? 'Light & Variable' : `${dir}°`,
    speed: `${speed} kt`,
    temp: temp != null ? (code.includes('+') || temp >= 0 ? `+${temp}°C` : `${temp}°C`) : null
  }
}

// ── Main App ──

export default function App() {
  const [metar, setMetar] = useState(null)
  const [taf, setTaf] = useState(null)
  const [tafRaw, setTafRaw] = useState('')
  const [windsAloft, setWindsAloft] = useState(null)
  const [notams, setNotams] = useState([])
  const [sunTimes, setSunTimes] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errors, setErrors] = useState([])

  const fetchAll = useCallback(async () => {
    const errs = []

    // Fetch METAR
    try {
      const res = await fetch('/api/metar')
      const data = await res.json()
      if (data && data.length > 0) {
        setMetar(parseMetar(data[0]))
      }
    } catch (e) {
      errs.push('METAR fetch failed')
    }

    // Fetch TAF from KSWF
    try {
      const res = await fetch('/api/taf')
      const data = await res.json()
      if (data && data.length > 0) {
        setTaf(data[0])
        setTafRaw(data[0].rawTAF || data[0].rawOb || '')
      }
    } catch (e) {
      errs.push('TAF fetch failed')
    }

    // Fetch Winds Aloft
    try {
      const res = await fetch('/api/winds')
      const text = await res.text()
      setWindsAloft(text)
    } catch (e) {
      errs.push('Winds aloft fetch failed')
    }

    // Fetch NOTAMs via FAA API
    try {
      const res = await fetch('/api/notams', {
        headers: { 'Accept': 'application/json' }
      })
      if (res.ok) {
        const data = await res.json()
        const items = data.items || data.notams || data || []
        setNotams(Array.isArray(items) ? items.slice(0, 10) : [])
      } else {
        setNotams([])
        errs.push('NOTAMs: API returned ' + res.status)
      }
    } catch (e) {
      setNotams([])
      errs.push('NOTAMs fetch failed — may need API key')
    }

    // Sun times
    const now = new Date()
    const sun = calcSunTimes(KMGJ_LAT, KMGJ_LON, now)
    setSunTimes(sun)

    setErrors(errs)
    setLastUpdated(new Date())
    setLoading(false)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    fetchAll()
    const interval = setInterval(fetchAll, 5 * 60 * 1000) // 5 min
    return () => clearInterval(interval)
  }, [fetchAll])

  const handleRefresh = () => {
    setRefreshing(true)
    fetchAll()
  }

  if (loading) {
    return (
      <div className="loading">
        <div className="loading-spinner" />
        <div className="loading-text">Loading briefing data...</div>
      </div>
    )
  }

  const assessment = goNoGo(metar)
  const densityAlt = metar ? calcDensityAltitude(metar.temp, metar.altimeter, FIELD_ELEV) : null
  const tafPeriods = decodeTafPeriods(taf)

  // Parse winds aloft for nearby station
  const windsData = parseWindsAloft(windsAloft)
  const nearbyWinds = windsData.find(w => w.station === 'EWR' || w.station === 'SWF' || w.station === 'HPN') || windsData[0]

  const altitudes = ['3000', '6000', '9000', '12000', '18000', '24000']

  return (
    <div className="app">
      {/* Header */}
      <div className="header">
        <div className="header-airport">✈️ KMGJ</div>
        <div className="header-name">Orange County Airport — Montgomery, NY</div>
        <div className="header-pilot">CFI: Aoun • DA40 • Field Elev: {FIELD_ELEV} ft</div>
        <div className="header-meta">
          <span>📅 {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'America/New_York' })}</span>
          <span>🕐 {new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' })}</span>
        </div>
      </div>

      {/* Errors */}
      {errors.length > 0 && (
        <div className="error-banner">
          ⚠️ {errors.join(' • ')}
        </div>
      )}

      {/* Flight Category */}
      {metar && (
        <div className={`flight-category-banner ${metar.flightCategory?.toLowerCase()}`}>
          <div className="flight-category-label">{metar.flightCategory}</div>
          <div className="flight-category-desc">{flightCategoryDescription(metar.flightCategory)}</div>
        </div>
      )}

      {/* Go / No-Go */}
      <div className={`go-nogo ${assessment.status}`}>
        {assessment.status === 'go' && '✅ GO FOR VFR TRAINING'}
        {assessment.status === 'caution' && '⚠️ CAUTION — USE JUDGMENT'}
        {assessment.status === 'nogo' && '🚫 NO-GO FOR VFR TRAINING'}
        {assessment.status === 'unknown' && '❓ INSUFFICIENT DATA'}
        <div className="go-nogo-reasons">{assessment.reasons.join(' • ')}</div>
      </div>

      {/* Saturday Flights */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">📋</span>
          <span className="card-title">Saturday Flights</span>
        </div>
        <div className="schedule-flights">
          <div className="schedule-flight">
            <div className="schedule-flight-time">9:00 AM</div>
            <div className="schedule-flight-label">Morning Block</div>
          </div>
          <div className="schedule-flight">
            <div className="schedule-flight-time">12:30 PM</div>
            <div className="schedule-flight-label">Afternoon Block</div>
          </div>
        </div>
      </div>

      {/* METAR */}
      {metar && (
        <div className="card">
          <div className="card-header">
            <span className="card-icon">🌤</span>
            <span className="card-title">Current METAR — KMGJ</span>
            <span className="card-subtitle">{formatLocalTime(metar.obsTime)}</span>
          </div>
          <div className="data-grid">
            <div className="data-item">
              <span className="data-label">Wind</span>
              <span className="data-value">{windString(metar.windDir, metar.windSpeed, metar.windGust)}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Visibility</span>
              <span className="data-value">{metar.visibility != null ? `${metar.visibility} SM` : '—'}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Ceiling</span>
              <span className="data-value">{metar.ceiling != null ? `${metar.ceiling} ft AGL` : 'Clear'}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Clouds</span>
              <span className="data-value small">{cloudString(metar.clouds)}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Temperature</span>
              <span className="data-value">{metar.temp != null ? `${metar.temp}°C / ${Math.round(metar.temp * 9/5 + 32)}°F` : '—'}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Dewpoint</span>
              <span className="data-value">{metar.dewpoint != null ? `${metar.dewpoint}°C / ${Math.round(metar.dewpoint * 9/5 + 32)}°F` : '—'}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Altimeter</span>
              <span className="data-value">{metar.altimeter != null ? `${metar.altimeter.toFixed(2)} inHg` : '—'}</span>
            </div>
            <div className="data-item">
              <span className="data-label">Spread</span>
              <span className="data-value">{metar.temp != null && metar.dewpoint != null ? `${(metar.temp - metar.dewpoint).toFixed(1)}°C` : '—'}</span>
            </div>
          </div>
          <div className="raw-text">{metar.raw}</div>
        </div>
      )}

      {/* Density Altitude */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">📐</span>
          <span className="card-title">Density Altitude</span>
        </div>
        {densityAlt != null ? (
          <>
            <div className="density-alt-value" style={{ color: densityAlt > 3000 ? 'var(--accent-yellow)' : densityAlt > 5000 ? 'var(--accent-red)' : 'var(--accent-green)' }}>
              {densityAlt.toLocaleString()} <span className="density-alt-unit">ft</span>
            </div>
            <div className="density-alt-note">
              Field elevation {FIELD_ELEV} ft • Pressure alt {Math.round(FIELD_ELEV + (29.92 - (metar?.altimeter || 29.92)) * 1000)} ft
            </div>
          </>
        ) : (
          <div className="density-alt-note">Insufficient data to calculate</div>
        )}
      </div>

      {/* TAF */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">📊</span>
          <span className="card-title">TAF — KSWF</span>
          <span className="card-subtitle">Nearest TAF</span>
        </div>
        {tafPeriods.length > 0 ? (
          tafPeriods.map((p, i) => (
            <div key={i} className="taf-period">
              <div className="taf-period-header">
                <span className="taf-period-type">{p.type || 'FM'}</span>
                <span className="taf-period-time">
                  {p.timeFrom ? formatZulu(new Date(p.timeFrom * 1000).toISOString()) : ''}
                  {p.timeTo ? ` → ${formatZulu(new Date(p.timeTo * 1000).toISOString())}` : ''}
                </span>
              </div>
              <div className="taf-period-details">
                Wind: {p.wind} • Vis: {p.visibility} • {p.clouds}
              </div>
            </div>
          ))
        ) : (
          <div className="notam-empty">No TAF data available</div>
        )}
        {tafRaw && <div className="raw-text">{tafRaw}</div>}
      </div>

      {/* Winds Aloft */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">💨</span>
          <span className="card-title">Winds Aloft</span>
          <span className="card-subtitle">{nearbyWinds?.station || 'N/A'}</span>
        </div>
        {nearbyWinds ? (
          <table className="winds-table">
            <thead>
              <tr>
                <th>Altitude</th>
                <th>Direction</th>
                <th>Speed</th>
                <th>Temp</th>
              </tr>
            </thead>
            <tbody>
              {nearbyWinds.data.slice(0, 6).map((code, i) => {
                const decoded = decodeWindTemp(code)
                return (
                  <tr key={i}>
                    <td style={{ color: 'var(--accent-blue)', fontWeight: 600 }}>{altitudes[i] || '—'} ft</td>
                    <td>{decoded.dir}</td>
                    <td>{decoded.speed}</td>
                    <td>{decoded.temp || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <div className="notam-empty">No winds aloft data available</div>
        )}
      </div>

      {/* Sunrise / Sunset */}
      {sunTimes && (
        <div className="card">
          <div className="card-header">
            <span className="card-icon">🌅</span>
            <span className="card-title">Sun Times</span>
            <span className="card-subtitle">KMGJ</span>
          </div>
          <div className="sun-times">
            <div className="sun-time">
              <span className="sun-emoji">🌅</span>
              <span className="sun-label">Sunrise</span>
              <span className="sun-value">
                {sunTimes.sunrise.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' })}
              </span>
            </div>
            <div className="sun-time">
              <span className="sun-emoji">🌇</span>
              <span className="sun-label">Sunset</span>
              <span className="sun-value">
                {sunTimes.sunset.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' })}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* NOTAMs */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">⚠️</span>
          <span className="card-title">NOTAMs — KMGJ</span>
        </div>
        <div className="notams-scroll">
          {notams.length > 0 ? (
            notams.map((n, i) => (
              <div key={i} className="notam-item">
                <div className="notam-text">
                  {n.properties?.coreNOTAMData?.notam?.text || n.text || n.message || JSON.stringify(n).substring(0, 200)}
                </div>
              </div>
            ))
          ) : (
            <div className="notam-empty">
              FAA NOTAM API requires registration.
              <a href="https://notams.aim.faa.gov/notamSearch/nsapp.html#/details?designatorCode=KMGJ" target="_blank" rel="noopener noreferrer" style={{display:'block', marginTop:'8px', color:'#60a5fa'}}>
                View KMGJ NOTAMs on FAA →
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Quick Links */}
      <div className="card">
        <div className="card-header">
          <span className="card-icon">🔗</span>
          <span className="card-title">Quick Links</span>
        </div>
        <div className="quick-links">
          <a className="quick-link" href="https://skyvector.com/airport/KMGJ" target="_blank" rel="noopener">
            🗺 SkyVector
          </a>
          <a className="quick-link" href="https://plan.foreflight.com" target="_blank" rel="noopener">
            ✈️ ForeFlight
          </a>
          <a className="quick-link" href="https://www.1800wxbrief.com" target="_blank" rel="noopener">
            📞 WxBrief
          </a>
          <a className="quick-link" href="https://aviationweather.gov/gfa/#area=ne&tab=obs&basemap=esriDark" target="_blank" rel="noopener">
            🌤 GFA
          </a>
          <a className="quick-link" href={`https://aviationweather.gov/metar/data?ids=KMGJ&format=decoded`} target="_blank" rel="noopener">
            📋 AWC
          </a>
          <a className="quick-link" href="https://tfr.faa.gov/tfr2/list.html" target="_blank" rel="noopener">
            🚫 TFRs
          </a>
        </div>
      </div>

      {/* Refresh bar */}
      <div className="refresh-bar">
        <span className="refresh-time">
          Updated {lastUpdated ? lastUpdated.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'America/New_York' }) : '—'}
        </span>
        <button className="refresh-btn" onClick={handleRefresh} disabled={refreshing}>
          {refreshing ? 'Refreshing...' : '↻ Refresh'}
        </button>
      </div>
    </div>
  )
}
