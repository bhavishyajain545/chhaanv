/*
 * Wet-bulb globe temperature (WBGT) from standard weather measurements.
 *
 * This file is a TypeScript translation of the C program "WBGT, Version 1.1" by
 * James C. Liljegren (Argonne National Laboratory), which implements:
 *
 *   Liljegren, J. C., R. A. Carhart, P. Lawday, S. Tschopp, and R. Sharp (2008).
 *   Modeling the Wet Bulb Globe Temperature Using Standard Meteorological Measurements.
 *   Journal of Occupational and Environmental Hygiene, 5(10), 645-655.
 *
 * It is the same algorithm that the US OSHA Outdoor WBGT Calculator uses
 * (https://www.osha.gov/heat-exposure/wbgt-calculator). tests/unit/liljegren.test.ts checks
 * this translation against 34 reference cases computed with that calculator's own code.
 *
 * The original notice, reproduced as its licence requires:
 *
 *                Copyright (c) 2008, UChicago Argonne, LLC
 *                        All Rights Reserved
 *
 *                         WBGT, Version 1.1
 *
 *                         James C. Liljegren
 *               Decision & Information Sciences Division
 *
 *                         OPEN SOURCE LICENSE
 *
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice,
 *    this list of conditions and the following disclaimer.  Software changes,
 *    modifications, or derivative works, should be noted with comments and
 *    the author and organization's name.
 *
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the documentation
 *    and/or other materials provided with the distribution.
 *
 * 3. Neither the names of UChicago Argonne, LLC or the Department of Energy
 *    nor the names of its contributors may be used to endorse or promote products
 *    derived from this software without specific prior written permission.
 *
 * 4. The software and the end-user documentation included with the
 *    redistribution, if any, must include the following acknowledgment:
 *
 *    "This product includes software produced by UChicago Argonne, LLC
 *    under Contract No. DE-AC02-06CH11357 with the Department of Energy."
 *
 * DISCLAIMER
 *
 * THE SOFTWARE IS SUPPLIED "AS IS" WITHOUT WARRANTY OF ANY KIND.
 *
 * NEITHER THE UNITED STATES GOVERNMENT, NOR THE UNITED STATES DEPARTMENT OF ENERGY,
 * NOR UCHICAGO ARGONNE, LLC, NOR ANY OF THEIR EMPLOYEES, MAKES ANY WARRANTY, EXPRESS
 * OR IMPLIED, OR ASSUMES ANY LEGAL LIABILITY OR RESPONSIBILITY FOR THE ACCURACY,
 * COMPLETENESS, OR USEFULNESS OF ANY INFORMATION, DATA, APPARATUS, PRODUCT, OR
 * PROCESS DISCLOSED, OR REPRESENTS THAT ITS USE WOULD NOT INFRINGE PRIVATELY OWNED RIGHTS.
 *
 * The solar position routine is by Nels Larson, Pacific Northwest National Laboratory
 * (Version 3.0, 1992; low-precision formulas of the Astronomical Almanac, 1990), as
 * distributed with the program above.
 *
 * Changes made for the Chhaanv project (2026, github.com/bhavishyajain545/chhaanv):
 *  - translated from C to TypeScript; double precision throughout; results returned as objects
 *  - the date is passed as a UTC timestamp instead of year/month/day/hour/minute/gmt
 *  - the solar position routine no longer refuses years outside 1950-2049 (its stated
 *    precision applies to 1950-2050)
 *  - when the direct-beam fraction is zero, the direct-beam terms are skipped (the C code
 *    multiplies them by zero), so a sun exactly on the horizon cannot produce NaN
 *  - when the original relaxed iteration does not settle within 50 steps (it can fail for
 *    extreme heat and humidity), the same balance equation is solved by bisection instead of
 *    returning the failure value -9999. Where the balance is undefined at an end of the bracket
 *    (a negative fourth-root argument at extreme wind), that end is moved in first. NaN is returned
 *    only if no solution is bracketed
 *  - the original day count is one day ahead in leap years after 2000 (it adds the current
 *    year's leap day twice); this translation uses the true date. The effect on WBGT is a few
 *    hundredths of a degree at most, and the unit tests measure it
 *  - `solveWbgt` (bottom of this file) is new: it takes an already known cosine of the zenith
 *    angle and direct fraction, for use with hourly mean data
 */

const DEG_RAD = 0.017453292519943295;
const RAD_DEG = 57.295779513082323;
const TWOPI = 6.2831853071795864;

// physical constants
export const SOLAR_CONST = 1367;
const STEFANB = 5.6696e-8;
const Cp = 1003.5;
const M_AIR = 28.97;
const M_H2O = 18.015;
const RATIO = (Cp * M_AIR) / M_H2O;
const R_GAS = 8314.34;
const R_AIR = R_GAS / M_AIR;
const Pr = Cp / (Cp + 1.25 * R_AIR);

// wick (natural wet-bulb thermometer)
const EMIS_WICK = 0.95;
const ALB_WICK = 0.4;
const D_WICK = 0.007;
const L_WICK = 0.0254;

// globe thermometer
const EMIS_GLOBE = 0.95;
const ALB_GLOBE = 0.05;
const D_GLOBE = 0.0508;

// ground surface
const EMIS_SFC = 0.999;
const ALB_SFC = 0.45;

// computational and physical limits
export const CZA_MIN = 0.00873;
export const NORMSOLAR_MAX = 0.85;
const REF_HEIGHT = 2.0;
const MIN_SPEED = 0.13;
const CONVERGENCE = 0.02;
const MAX_ITER = 50;

/** fractional part with the sign of x, as C's modf() */
const frac = (x: number) => x - Math.trunc(x);

/**
 * Solve t = f(t). First the original scheme: start from `guess`, stop when a step moves less than
 * 0.02 K, relax by 0.9/0.1, at most 50 steps. If that does not settle, bisect f(t) - t on [lo, hi]
 * (f decreases with t in both balances, so the root is unique when the interval brackets it).
 */
function solveBalance(f: (t: number) => number, guess: number, lo: number, hi: number): number {
  let prev = guess;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    const next = f(prev);
    if (!Number.isFinite(next)) break;
    if (Math.abs(next - prev) < CONVERGENCE) return next;
    prev = 0.9 * prev + 0.1 * next;
  }
  let a = lo;
  let b = hi;
  let ga = f(a) - a;
  let gb = f(b) - b;
  // The balance can be undefined far from the answer (a negative fourth-root argument at extreme wind).
  // Move that end in to the edge of where it is defined, found by bisection, so the root stays inside.
  if (!Number.isFinite(gb) && Number.isFinite(ga)) {
    let ok = a;
    let bad = b;
    for (let i = 0; i < 60 && bad - ok > 1e-6; i++) {
      const m = 0.5 * (ok + bad);
      if (Number.isFinite(f(m))) ok = m;
      else bad = m;
    }
    b = ok;
    gb = f(b) - b;
  } else if (!Number.isFinite(ga) && Number.isFinite(gb)) {
    let ok = b;
    let bad = a;
    for (let i = 0; i < 60 && ok - bad > 1e-6; i++) {
      const m = 0.5 * (ok + bad);
      if (Number.isFinite(f(m))) ok = m;
      else bad = m;
    }
    a = ok;
    ga = f(a) - a;
  }
  if (!Number.isFinite(ga) || !Number.isFinite(gb) || ga * gb > 0) return NaN;
  for (let i = 0; i < 60 && b - a > 1e-4; i++) {
    const m = 0.5 * (a + b);
    const gm = f(m) - m;
    if (!Number.isFinite(gm)) return NaN;
    if ((ga > 0) === (gm > 0)) {
      a = m;
      ga = gm;
    } else {
      b = m;
    }
  }
  return 0.5 * (a + b);
}

/** Saturation vapour pressure over liquid water, mb. tk in kelvin. Buck (1981). */
export function esat(tk: number): number {
  const y = (tk - 273.15) / (tk - 32.18);
  return 1.004 * 6.1121 * Math.exp(17.502 * y);
}

/** Dew point, K, from vapour pressure in mb. */
export function dewPoint(e: number): number {
  const z = Math.log(e / (6.1121 * 1.004));
  return 273.15 + (240.97 * z) / (17.502 - z);
}

/** Viscosity of air, kg/(m s). tk in kelvin. */
export function viscosity(tk: number): number {
  const sigma = 3.617;
  const epsKappa = 97.0;
  const tr = tk / epsKappa;
  const omega = ((tr - 2.9) / 0.4) * -0.034 + 1.048;
  return (2.6693e-6 * Math.sqrt(M_AIR * tk)) / (sigma * sigma * omega);
}

/** Thermal conductivity of air, W/(m K). */
function thermalCond(tk: number): number {
  return (Cp + 1.25 * R_AIR) * viscosity(tk);
}

/** Diffusivity of water vapour in air, m2/s. */
function diffusivity(tk: number, pair: number): number {
  const pcritAir = 36.4;
  const pcritH2o = 218;
  const tcritAir = 132;
  const tcritH2o = 647.3;
  const a = 3.64e-4;
  const b = 2.334;
  const pcrit13 = Math.pow(pcritAir * pcritH2o, 1 / 3);
  const tcrit512 = Math.pow(tcritAir * tcritH2o, 5 / 12);
  const tcrit12 = Math.sqrt(tcritAir * tcritH2o);
  const mmix = Math.sqrt(1 / M_AIR + 1 / M_H2O);
  const patm = pair / 1013.25;
  return ((a * Math.pow(tk / tcrit12, b) * pcrit13 * tcrit512 * mmix) / patm) * 1e-4;
}

/** Heat of evaporation, J/kg. */
function evap(tk: number): number {
  return ((313.15 - tk) / 30) * -71100 + 2.4073e6;
}

/** Atmospheric emissivity. rh as a fraction. */
function emisAtm(tk: number, rh: number): number {
  return 0.575 * Math.pow(rh * esat(tk), 0.143);
}

/** Convective heat transfer coefficient for flow around a sphere, W/(m2 K). */
function hSphereInAir(diameter: number, tk: number, pair: number, speed: number): number {
  const density = (pair * 100) / (R_AIR * tk);
  const re = (Math.max(speed, MIN_SPEED) * density * diameter) / viscosity(tk);
  const nu = 2.0 + 0.6 * Math.sqrt(re) * Math.pow(Pr, 0.3333);
  return (nu * thermalCond(tk)) / diameter;
}

/** Convective heat transfer coefficient for a long cylinder in cross flow, W/(m2 K). */
function hCylinderInAir(diameter: number, tk: number, pair: number, speed: number): number {
  const a = 0.56;
  const b = 0.281;
  const c = 0.4;
  const density = (pair * 100) / (R_AIR * tk);
  const re = (Math.max(speed, MIN_SPEED) * density * diameter) / viscosity(tk);
  const nu = b * Math.pow(re, 1 - c) * Math.pow(Pr, 1 - a);
  return (nu * thermalCond(tk)) / diameter;
}

/**
 * Globe temperature, degC.
 * tk air temperature K; rh fraction; pair mb; speed m/s at 2 m; solar W/m2;
 * fdir fraction of the irradiance in the direct beam; cza cosine of the solar zenith angle.
 */
export function tGlobe(tk: number, rh: number, pair: number, speed: number, solar: number, fdir: number, cza: number): number {
  const tsfc = tk;
  const direct = fdir > 0 ? fdir * (1 / (2 * cza) - 1) : 0;
  const balance = (prev: number) => {
    const tref = 0.5 * (prev + tk); // evaluate properties at the average temperature
    const h = hSphereInAir(D_GLOBE, tref, pair, speed);
    return Math.pow(
      0.5 * (emisAtm(tk, rh) * Math.pow(tk, 4) + EMIS_SFC * Math.pow(tsfc, 4)) -
        (h / (STEFANB * EMIS_GLOBE)) * (prev - tk) +
        (solar / (2 * STEFANB * EMIS_GLOBE)) * (1 - ALB_GLOBE) * (direct + 1 + ALB_SFC),
      0.25,
    );
  };
  // first guess is the air temperature
  return solveBalance(balance, tk, tk - 40, tk + 120) - 273.15;
}

/**
 * Wet-bulb temperature, degC: natural wet-bulb when `radiative` is true, psychrometric when false.
 * Arguments as for tGlobe.
 */
export function tWetBulb(tk: number, rh: number, pair: number, speed: number, solar: number, fdir: number, cza: number, radiative: boolean): number {
  const a = 0.56; // from Bedingfield and Drew
  const tsfc = tk;
  const eair = rh * esat(tk);
  const tdew = dewPoint(eair);
  const direct = fdir > 0 ? fdir * (Math.tan(Math.acos(cza)) / Math.PI + (0.25 * D_WICK) / L_WICK) : 0;
  const balance = (prev: number) => {
    const tref = 0.5 * (prev + tk);
    const h = hCylinderInAir(D_WICK, tref, pair, speed);
    const fatm =
      STEFANB * EMIS_WICK * (0.5 * (emisAtm(tk, rh) * Math.pow(tk, 4) + EMIS_SFC * Math.pow(tsfc, 4)) - Math.pow(prev, 4)) +
      (1 - ALB_WICK) * solar * ((1 - fdir) * (1 + (0.25 * D_WICK) / L_WICK) + direct + ALB_SFC);
    const ewick = esat(prev);
    const density = (pair * 100) / (R_AIR * tref);
    const sc = viscosity(tref) / (density * diffusivity(tref, pair));
    return tk - ((evap(tref) / RATIO) * (ewick - eair)) / (pair - ewick) * Math.pow(Pr / sc, a) + (radiative ? fatm / h : 0);
  };
  // first guess is the dew point temperature; the wick cannot reach the boiling point at this pressure
  const hi = Math.min(tk + 60, dewPoint(0.98 * pair));
  return solveBalance(balance, tdew, tdew - 30, hi) - 273.15;
}

export interface SolarPosition {
  /** solar altitude in degrees, with the refraction correction added */
  altitude: number;
  /** cosine of the solar zenith angle */
  cza: number;
  /** distance of the Sun from the Earth, astronomical units */
  distance: number;
  /** apparent declination, degrees */
  declination: number;
}

/**
 * Position of the Sun for a UTC instant (milliseconds since the Unix epoch) at a place.
 * latitude north positive, longitude east positive, both in degrees.
 */
export function solarPosition(utcMs: number, latitude: number, longitude: number): SolarPosition {
  const DAY = 86_400_000;
  const J2000 = Date.UTC(2000, 0, 1, 12, 0, 0);
  const dayStart = Math.floor(utcMs / DAY) * DAY; // 0 hours UT of the date
  const dayFraction = (utcMs - dayStart) / DAY;
  const days0h = (dayStart - J2000) / DAY;
  const centJ2000 = days0h / 36525.0; // Julian centuries since J2000 at 0 hours UT of the date
  const daysJ2000 = days0h + dayFraction;
  const ut = dayFraction * 24.0;

  // Astronomical Almanac 1990, C24
  const meanAnomaly = frac((357.528 + 0.9856003 * daysJ2000) / 360.0) * TWOPI;
  const meanLongitude = frac((280.46 + 0.9856474 * daysJ2000) / 360.0) * TWOPI;
  const meanObliquity = (23.439 - 4.0e-7 * daysJ2000) * DEG_RAD;
  const eclipticLong = (1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2.0 * meanAnomaly)) * DEG_RAD + meanLongitude;
  const distance = 1.00014 - 0.01671 * Math.cos(meanAnomaly) - 0.00014 * Math.cos(2.0 * meanAnomaly);

  let apRa = Math.atan2(Math.cos(meanObliquity) * Math.sin(eclipticLong), Math.cos(eclipticLong));
  if (apRa < 0.0) apRa += TWOPI;
  apRa = frac(apRa / TWOPI) * 24.0; // hours
  const apDec = Math.asin(Math.sin(meanObliquity) * Math.sin(eclipticLong));

  // local mean sidereal time, A. A. 1990, B6-B7
  let gmst0h = 24110.54841 + centJ2000 * (8640184.812866 + centJ2000 * (0.093104 - centJ2000 * 6.2e-6));
  gmst0h = frac(gmst0h / 3600.0 / 24.0) * 24.0;
  if (gmst0h < 0.0) gmst0h += 24.0;
  let lmst = gmst0h + ut * 1.00273790934 + longitude / 15.0;
  lmst = frac(lmst / 24.0) * 24.0;
  if (lmst < 0.0) lmst += 24.0;

  // local hour angle, altitude and refraction, A. A. 1990, B61-B62
  let localHa = lmst - apRa;
  if (localHa < -12.0) localHa += 24.0;
  else if (localHa > 12.0) localHa -= 24.0;
  const lat = latitude * DEG_RAD;
  const ha = (localHa / 24.0) * TWOPI;
  const altitudeRad = Math.asin(Math.sin(apDec) * Math.sin(lat) + Math.cos(apDec) * Math.cos(ha) * Math.cos(lat));
  const tanAlt = Math.abs(altitudeRad) < 1.57079615 ? Math.tan(altitudeRad) : 6.0e6;
  let altitude = altitudeRad * RAD_DEG;

  const pressure = 1013.25; // standard atmosphere
  const temp = 15.0;
  let refraction = 0.0;
  if (!(altitude < -1.0 || tanAlt === 6.0e6)) {
    if (altitude < 19.225) {
      refraction = ((0.1594 + altitude * (0.0196 + 0.00002 * altitude)) * pressure) / ((1.0 + altitude * (0.505 + 0.0845 * altitude)) * (273.0 + temp));
    } else {
      refraction = (0.00452 * (pressure / (273.0 + temp))) / tanAlt;
    }
  }
  altitude += refraction; // as in the WBGT program, to match Michalsky's sunae
  return { altitude, cza: Math.cos((90.0 - altitude) * DEG_RAD), distance, declination: apDec * RAD_DEG };
}

export interface SolarParameters {
  /** irradiance after capping it at 85 % of the top-of-atmosphere value, W/m2 */
  solar: number;
  cza: number;
  /** fraction of the irradiance in the direct beam, 0 to 0.9 */
  fdir: number;
}

/** Direct-beam fraction and capped irradiance from a measured irradiance and the top-of-atmosphere value. */
export function directFraction(solar: number, toaSolar: number): { solar: number; fdir: number } {
  if (!(toaSolar > 0)) return { solar, fdir: 0 };
  const normsolar = Math.min(solar / toaSolar, NORMSOLAR_MAX);
  if (!(normsolar > 0)) return { solar: normsolar * toaSolar, fdir: 0 };
  const fdir = Math.exp(3 - 1.34 * normsolar - 1.65 / normsolar);
  return { solar: normsolar * toaSolar, fdir: Math.max(Math.min(fdir, 0.9), 0.0) };
}

/** Cosine of the zenith angle and direct-beam fraction for an instant, as calc_solar_parameters. */
export function solarParameters(utcMs: number, latitude: number, longitude: number, solar: number): SolarParameters {
  const pos = solarPosition(utcMs, latitude, longitude);
  let toaSolar = (SOLAR_CONST * Math.max(0, pos.cza)) / (pos.distance * pos.distance);
  if (pos.cza < CZA_MIN) toaSolar = 0; // the sun is not fully above the horizon
  const d = directFraction(solar, toaSolar);
  return { solar: d.solar, cza: pos.cza, fdir: d.fdir };
}

/** Stability class (1 = A, very unstable ... 6 = F, very stable). EPA-454/5-99-005, section 6.2.5. */
export function stabilityClass(daytime: boolean, speed: number, solar: number, dT: number): number {
  const lsrdt = [
    [1, 1, 2, 4, 0, 5, 6, 0],
    [1, 2, 3, 4, 0, 5, 6, 0],
    [2, 2, 3, 4, 0, 4, 4, 0],
    [3, 3, 4, 4, 0, 0, 0, 0],
    [3, 4, 4, 4, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ];
  let i: number;
  let j: number;
  if (daytime) {
    j = solar >= 925.0 ? 0 : solar >= 675.0 ? 1 : solar >= 175.0 ? 2 : 3;
    i = speed >= 6.0 ? 4 : speed >= 5.0 ? 3 : speed >= 3.0 ? 2 : speed >= 2.0 ? 1 : 0;
  } else {
    j = dT >= 0.0 ? 6 : 5;
    i = speed >= 2.5 ? 2 : speed >= 2.0 ? 1 : 0;
  }
  return lsrdt[i][j];
}

/** Wind speed at 2 m estimated from a speed at another height, m/s. */
export function estWindSpeed(speed: number, zspeed: number, stability: number, urban: boolean): number {
  const urbanExp = [0.15, 0.15, 0.2, 0.25, 0.3, 0.3];
  const ruralExp = [0.07, 0.07, 0.1, 0.15, 0.35, 0.55];
  const exponent = (urban ? urbanExp : ruralExp)[stability - 1];
  return Math.max(speed * Math.pow(REF_HEIGHT / zspeed, exponent), MIN_SPEED);
}

export interface WbgtInput {
  /** the instant the inputs are centred on, UTC milliseconds */
  utcMs: number;
  /** degrees, north positive */
  lat: number;
  /** degrees, east positive */
  lon: number;
  /** solar irradiance on a horizontal surface, W/m2 */
  solar: number;
  /** barometric pressure, mb (hPa) */
  pres: number;
  /** air (dry bulb) temperature, degC */
  tair: number;
  /** relative humidity, % */
  rh: number;
  /** wind speed, m/s */
  speed: number;
  /** height of the wind measurement, m */
  zspeed: number;
  /** vertical temperature difference (upper minus lower), degC; only its sign is used, at night */
  dT: number;
  /** urban (true) or rural (false) wind profile */
  urban: boolean;
}

export interface WbgtResult {
  /** wind speed at 2 m, m/s */
  speed2m: number;
  /** globe temperature, degC */
  tg: number;
  /** natural wet-bulb temperature, degC */
  tnwb: number;
  /** psychrometric wet-bulb temperature, degC */
  tpsy: number;
  /** outdoor wet-bulb globe temperature, degC: 0.1 Tair + 0.2 Tg + 0.7 Tnwb. NaN if the model did not converge. */
  wbgt: number;
  cza: number;
  fdir: number;
  /** irradiance actually used, W/m2 */
  solar: number;
}

/** WBGT for one instant: the calc_wbgt routine of the original program. */
export function calcWbgt(input: WbgtInput): WbgtResult {
  const sp = solarParameters(input.utcMs, input.lat, input.lon, input.solar);
  let speed = input.speed;
  if (input.zspeed !== REF_HEIGHT) {
    const stability = stabilityClass(sp.cza > 0, input.speed, sp.solar, input.dT);
    speed = estWindSpeed(input.speed, input.zspeed, stability, input.urban);
  }
  return solveWbgt({ tair: input.tair, rh: input.rh, pres: input.pres, speed2m: speed, solar: sp.solar, fdir: sp.fdir, cza: sp.cza });
}

export interface SolveInput {
  tair: number;
  rh: number;
  pres: number;
  /** wind speed at 2 m, m/s */
  speed2m: number;
  /** irradiance to use, W/m2 (already capped) */
  solar: number;
  fdir: number;
  cza: number;
}

/** The heat and mass balances for a known sun geometry: globe, natural and psychrometric wet-bulb, WBGT. */
export function solveWbgt(s: SolveInput): WbgtResult {
  const tk = s.tair + 273.15;
  const rh = 0.01 * s.rh;
  const tg = tGlobe(tk, rh, s.pres, s.speed2m, s.solar, s.fdir, s.cza);
  const tnwb = tWetBulb(tk, rh, s.pres, s.speed2m, s.solar, s.fdir, s.cza, true);
  const tpsy = tWetBulb(tk, rh, s.pres, s.speed2m, s.solar, s.fdir, s.cza, false);
  return { speed2m: s.speed2m, tg, tnwb, tpsy, wbgt: 0.1 * s.tair + 0.2 * tg + 0.7 * tnwb, cza: s.cza, fdir: s.fdir, solar: s.solar };
}
