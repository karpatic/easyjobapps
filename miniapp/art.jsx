import React from 'react'

const lines = {
  home: 'M3 10l9-7 9 7v9a2 2 0 01-2 2h-4v-7H9v7H5a2 2 0 01-2-2z',
  jobs: 'M4 7h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V9q0-2 2-2zM8 7V5q0-2 2-2h4q2 0 2 2v2M2 11q10 5 20 0M12 13v3',
  docs: 'M4 4q0-2 2-2h8l6 6v12q0 2-2 2H6q-2 0-2-2zM14 2v6h6M8 12h7M8 16h5',
  transfer: 'M3 7h17l-4-4M21 17H4l4 4',
  down: 'M6 9l6 6 6-6', next: 'M9 6l6 6-6 6',
  plus: 'M5 12h14M12 5v14', x: 'M6 6l12 12M6 18L18 6',
  scan: 'M3 8V5q0-2 2-2h3M16 3h3q2 0 2 2v3M3 16v3q0 2 2 2h3M16 21h3q2 0 2-2v-3M8 12l3 3 5-6',
  pen: 'M4 16L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4M13 21h8',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  user: 'M16 7a4 4 0 11-8 0 4 4 0 118 0M4 21a8 7 0 0116 0',
  save: 'M12 3v12M7 10l5 5 5-5M3 15v5h18v-5',
  open: 'M12 16V3M7 8l5-5 5 5M3 15v5h18v-5',
  check: 'M4 12l5 5L20 6', info: 'M22 12a10 10 0 11-20 0 10 10 0 0120 0M12 11v5M12 7v.2',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 118 0v3M12 14v3',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
}
export function Icon({ name, size = 20 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
    {name === 'star' ? <path fill="#ffba29" stroke="#e79b0b" strokeWidth="1.1" d="M12 1.5l3.4 6.7 7.3 1.2-5.2 5.2 1.2 7.3L12 18.5l-6.7 3.4 1.2-7.3-5.2-5.2 7.3-1.2z"/> : <path d={lines[name]}/>}
  </svg>
}

export function Brand() {
  return <svg aria-hidden="true" width="35" height="35" viewBox="0 0 36 36">
    <rect width="36" height="36" rx="11" fill="#075a49"/>
    <path d="M6 16L30 7 21 30l-5-9 9-10-12 8z" fill="#edfff5"/>
    <path d="M13 19l12-8-9 10-3 5z" fill="#8ee4b9"/>
  </svg>
}

export function Logo({ name }) {
  const simple = <span className="logo simple">{name.trim()[0]}</span>
  if (name === 'Orbit Labs') return <svg className="logo" aria-hidden="true" viewBox="0 0 48 48">
    <rect width="48" height="48" rx="14" fill="#6541cd"/>
    <circle cx="24" cy="24" r="10.4" fill="#fff"/>
    <ellipse cx="24" cy="24" rx="18.1" ry="6.3" transform="rotate(-36 24 24)" stroke="#cfbcff" strokeWidth="2.1" fill="none"/>
    <path d="M15.6 30a10.35 10.35 0 0116.8-12z" fill="white"/>
  </svg>
  if (name === 'Fern Studio') return <svg className="logo" aria-hidden="true" viewBox="0 0 48 48">
    <rect width="48" height="48" rx="14" fill="#c9f3c9"/>
    <path d="M13 35V13h11q0 11-11 11h11q0 11-11 11M24 24V13h11q0 11-11 11" fill="#166850"/>
  </svg>
  if (name === 'Forma') return <svg className="logo" aria-hidden="true" viewBox="0 0 48 48">
    <rect width="48" height="48" rx="14" fill="#ffdfc9"/>
    <path d="M10 33L23 12h8L18 33zm12 0l9-15 7 15z" fill="#d95323"/>
  </svg>
  return simple
}

function Pines({ trees, color }) {
  return <g fill={color}>{trees.map(([x,y,s], i) =>
    <path key={i} transform={'translate('+x+' '+y+') scale('+s+')'} d="M-2 0v-14l-13 2 8-18-5 2 8-19-4 3L0-70l8 26-4-3 8 19-5-2 8 18-13-2V0z"/>
  )}</g>
}

export function Hills() {
  return <svg viewBox="0 0 560 230" preserveAspectRatio="xMaxYMax meet" aria-hidden="true" className="hills">
    <circle cx="405" cy="104" r="84" fill="#f7f4c2" opacity=".46"/>
    <circle cx="405" cy="104" r="62" fill="#ffe099"/>
    <circle cx="405" cy="104" r="49" fill="#ffcd6b"/>
    <g fill="#fffef0">
      <path d="M256 75q1-8 12-7 14-23 32-2 12-1 17 9zM461 45q4-9 12-7 10-20 27-2 14-2 20 9zM355 94q6-8 19-6 13-15 21 0 12-2 17 6z"/>
    </g>
    <path d="M120 199Q240 65 324 112T462 104T575 93V232H120" fill="#a2dbbe"/>
    <path d="M183 190Q275 164 357 132T458 124T572 76V232H183" fill="#63bd9d"/>
    <Pines color="#459e84" trees={[[440,152,.4],[456,144,.49],[468,148,.68],[480,143,.52],[501,141,.81],[533,130,.75],[546,118,.42]]}/>
    <path d="M98 216Q209 106 315 156T568 115V232H98" fill="#399680"/>
    <path d="M147 218Q254 162 338 161C457 160 485 95 560 138V232H147" fill="#87c972"/>
    <path d="M0 230Q102 226 170 191Q265 144 375 179Q471 217 560 177V232H0" fill="#5bb18b"/>
    <path d="M270 231C274 204 404 201 388 181S327 164 379 154C409 148 448 147 433 141C463 148 394 153 382 156C351 163 397 168 407 177C436 205 322 211 324 231" fill="#ffedb9"/>
    <Pines color="#187663" trees={[[156,219,.54],[185,211,.79],[207,205,.62],[218,209,.41],[460,205,.74],[503,188,1.04],[529,201,.94],[546,182,1.42]]}/>
    <path d="M0 231Q144 175 244 231M344 231Q425 211 474 183T560 160V232" fill="#176959"/>
    <Pines color="#0a514a" trees={[[109,233,.46],[136,234,.72],[167,245,.42],[482,240,1.3],[528,230,1.78],[560,220,1.28]]}/>
    <path d="M549 204Q489 190 415 232H560v-30" fill="#0a514a"/>
    <path d="M172 118c61-32 107 28 116-9 10-42-57-1-10 8 30 6 49-43 61-59" stroke="#26745f" strokeWidth="2" fill="none" strokeDasharray="4 6" strokeLinecap="round"/>
    <g transform="translate(316,18) rotate(5 30 22)">
      <path d="M0 22L64 0 41 53 29 32 50 10 21 29z" fill="#075a49"/>
      <path d="M21 29L50 10 29 32 21 43z" fill="#4aa98a"/>
      <path d="M21 43l8-11 4 6z" fill="#123c37"/>
    </g>
    <path d="M259 24q5-3 9 2 1-5 8-5M233 34q4-2 7 2 3-4 8-3" stroke="#196454" strokeWidth="2" strokeLinecap="round" fill="none"/>
  </svg>
}
