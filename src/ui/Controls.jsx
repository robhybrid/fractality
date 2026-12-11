import { useEffect, useRef, useState } from "react";
import { MoviePanel } from "./MoviePanel.jsx";
import { nudge, placesOf, stepOf } from "./numberField.js";

const identity = (v) => v;

/**
 * A range slider whose readout is also a number field. `toField`/`fromField`
 * map between the slider's value and the number you type (Iterations slides in
 * log2 but types as a count); `places` sets the resting readout's decimals.
 */
function Slider({ label, min, max, step, value, onChange, disabled, toField = identity, fromField = identity, places, prefix, suffix }) {
  const [local, setLocal] = useState(value);
  const [text, setText] = useState(null);
  const dragging = useRef(false);
  const typed = useRef(null);
  const before = useRef(value);
  useEffect(() => {
    if (!dragging.current) setLocal(value);
  }, [value]);

  const resting = () => {
    if (typed.current && typed.current.value === local) return typed.current.text;
    const shown = toField(local);
    return Number.isFinite(shown) ? shown.toFixed(places ?? placesOf(step)) : "";
  };
  const shown = text ?? resting();

  const apply = (next) => {
    setText(next);
    if (next.trim() === "") return;
    const v = fromField(Number(next));
    if (!Number.isFinite(v)) return;
    typed.current = { text: next, value: v };
    setLocal(v);
    onChange(v);
  };

  return (
    <div className={disabled ? "slider disabled" : "slider"}>
      <span>
        {label}
        <b>
          {prefix}
          <input
            type="number"
            className="slider-value"
            inputMode="decimal"
            step={stepOf(shown)}
            value={shown}
            disabled={disabled}
            aria-label={`${label} value`}
            style={{ width: `calc(${Math.max(2, shown.length)}ch + ${text === null ? 2 : 20}px)` }}
            onFocus={(event) => {
              before.current = local;
              setText(resting());
              event.currentTarget.select();
            }}
            onBlur={() => setText(null)}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                const next = nudge(shown, event.key === "ArrowUp" ? 1 : -1);
                if (next !== null) apply(next);
              } else if (event.key === "Enter") {
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                typed.current = null;
                setLocal(before.current);
                onChange(before.current);
                event.currentTarget.blur();
              }
            }}
            onChange={(event) => {
              const raw = event.target.value;
              // Spinner clicks arrive without an inputType; redo them on the digits so "1.29" steps to "1.30".
              if (!event.nativeEvent.inputType && raw !== "" && shown !== "" && Number(raw) !== Number(shown)) {
                const next = nudge(shown, Number(raw) > Number(shown) ? 1 : -1);
                if (next !== null) return apply(next);
              }
              apply(raw);
            }}
          />
          {suffix}
        </b>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={local}
        disabled={disabled}
        onPointerDown={() => {
          dragging.current = true;
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onChange={(event) => {
          const next = Number(event.target.value);
          typed.current = null;
          setLocal(next);
          onChange(next);
        }}
      />
    </div>
  );
}

function zoomText(log10) {
  if (log10 < 6) return `${Math.round(10 ** log10).toLocaleString()}×`;
  const e = Math.floor(log10);
  return `${(10 ** (log10 - e)).toFixed(1)}e${e}×`;
}

function clip(text, keep = 18) {
  return text.length > keep ? `${text.slice(0, keep)}…` : text;
}

function coordsText(snap) {
  if (snap.family === "ray") return `yaw ${snap.yaw.toFixed(2)} · pitch ${snap.pitch.toFixed(2)} · roll ${(snap.roll || 0).toFixed(2)} · dist ${snap.dist.toFixed(2)}`;
  if (snap.frameDepth) return `depth ${snap.frameDepth} · zoom ${zoomText(snap.zoomLog10)}`;
  if (snap.center) {
    const [re, im] = snap.center;
    const neg = im.startsWith("-");
    return `${clip(re)} ${neg ? "−" : "+"} ${clip(neg ? im.slice(1) : im)}i · zoom ${zoomText(snap.zoomLog10)}`;
  }
  const zoom = snap.zoomLog10 > 3 ? ` · zoom ${zoomText(snap.zoomLog10)}` : "";
  return `${snap.cx.toFixed(5)}  ${snap.cy >= 0 ? "+" : "−"} ${Math.abs(snap.cy).toFixed(5)}i · r ${snap.radius.toExponential(2)}${zoom}`;
}

/** Marble Marcher fold parameters plus per-param animation (cyclic rotations, wave others). */
function MarbleParams({ snap, engine }) {
  const span = snap.padSpan || 12;
  const anim = snap.marbleAnim || {};
  const keys = snap.marbleAnimKeys || [];
  return (
    <div className="marble-params">
      <Slider label="Angle Z" min={-span} max={span} step={0.01} value={snap.juliaRe} onChange={(v) => engine.setMarbleAngle(1, v)} />
      <Slider label="Angle X" min={-span} max={span} step={0.01} value={snap.juliaIm} onChange={(v) => engine.setMarbleAngle(2, v)} />
      <Slider label="Offset X" min={-12} max={12} step={0.01} value={snap.fracShift[0]} onChange={(v) => engine.setFracShift(0, v)} />
      <Slider label="Offset Y" min={-12} max={12} step={0.01} value={snap.fracShift[1]} onChange={(v) => engine.setFracShift(1, v)} />
      <Slider label="Offset Z" min={-12} max={12} step={0.01} value={snap.fracShift[2]} onChange={(v) => engine.setFracShift(2, v)} />
      {snap.orbitColor ? (
        <>
          <Slider label="Orbit colour R" min={-2} max={2} step={0.01} value={snap.orbitColor[0]} onChange={(v) => engine.setOrbitColor(0, v)} />
          <Slider label="Orbit colour G" min={-2} max={2} step={0.01} value={snap.orbitColor[1]} onChange={(v) => engine.setOrbitColor(1, v)} />
          <Slider label="Orbit colour B" min={-2} max={2} step={0.01} value={snap.orbitColor[2]} onChange={(v) => engine.setOrbitColor(2, v)} />
        </>
      ) : null}

      <p className="marble-anim-title">Animate folds</p>
      <Slider
        label="Anim speed"
        min={0}
        max={3}
        step={0.01}
        value={snap.marbleAnimSpeed ?? 1}
        suffix="×"
        onChange={(v) => engine.setMarbleAnimSpeed(v)}
      />
      {keys.map((item) => {
        const slot = anim[item.id] || { on: false, mode: item.modes[0], speed: 0.4, amp: 0.2 };
        const cyclic = item.kind === "angle";
        const wave = (slot.mode || item.modes[0]) === "wave";
        return (
          <div key={item.id} className={`marble-anim-row${slot.on ? " on" : ""}`}>
            <label className="check">
              <input
                type="checkbox"
                checked={!!slot.on}
                onChange={(event) => engine.setMarbleAnim(item.id, { on: event.target.checked })}
              />
              {item.label}
            </label>
            <div className="marble-anim-controls">
              {cyclic ? (
                <select
                  value={slot.mode || "cycle"}
                  disabled={!slot.on}
                  onChange={(event) => engine.setMarbleAnim(item.id, { mode: event.target.value })}
                  aria-label={`${item.label} animation mode`}
                >
                  <option value="cycle">Cyclic</option>
                  <option value="wave">Wave</option>
                </select>
              ) : (
                <span className="marble-anim-mode">Wave</span>
              )}
              <label className="marble-mini">
                Speed
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={slot.speed ?? 0.4}
                  disabled={!slot.on}
                  onChange={(event) => engine.setMarbleAnim(item.id, { speed: Number(event.target.value) })}
                />
              </label>
              {wave ? (
                <label className="marble-mini">
                  Amp
                  <input
                    type="range"
                    min={0}
                    max={item.kind === "angle" ? 2 : 1}
                    step={0.01}
                    value={slot.amp ?? 0.2}
                    disabled={!slot.on}
                    onChange={(event) => engine.setMarbleAnim(item.id, { amp: Number(event.target.value) })}
                  />
                </label>
              ) : (
                <span />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The Julia constant as a point on the complex plane: click or drag to place
 * it, Shift-drag to nudge it ten times finer. `padSpan` widens the plane for
 * fractals whose parameters are angles rather than a classic Julia seed.
 */
function JuliaPad({ snap, engine }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const re = snap.juliaRe;
  const im = snap.juliaIm;
  const span = snap.padSpan || 2;
  const toPad = (v) => ((v + span) / (2 * span)) * 100;
  const place = (event) => {
    const rect = ref.current.getBoundingClientRect();
    const d = drag.current;
    if (event.shiftKey && d) {
      const k = (2 * span) / rect.width / 10;
      engine.setJulia(d.re + (event.clientX - d.x) * k, d.im - (event.clientY - d.y) * k);
      return;
    }
    const x = ((event.clientX - rect.left) / rect.width) * 2 * span - span;
    const y = span - ((event.clientY - rect.top) / rect.height) * 2 * span;
    engine.setJulia(Math.max(-span, Math.min(span, x)), Math.max(-span, Math.min(span, y)));
  };
  const anglePad = (snap.padSpan || 2) > 2;
  return (
    <div className="julia">
      <span>
        {snap.pointerLabel || "Julia constant"} <kbd>C</kbd>
        <b>
          {anglePad
            ? `${re.toFixed(3)} · ${im.toFixed(3)}`
            : `${re.toFixed(4)} ${im < 0 ? "−" : "+"} ${Math.abs(im).toFixed(4)}i`}
        </b>
      </span>
      <div
        ref={ref}
        className="julia-pad"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, re, im };
          if (!event.shiftKey) place(event);
        }}
        onPointerMove={(event) => {
          if (drag.current) place(event);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <i className="axis-x" />
        <i className="axis-y" />
        <i className="dot" style={{ left: `${toPad(re)}%`, top: `${100 - toPad(im)}%` }} />
      </div>
    </div>
  );
}

const coarse = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
/** Same breakpoint as the bottom-sheet panel CSS: phones, tablets, and narrow windows. */
const mobileChrome = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse), (max-width: 700px)").matches;

const OVERLAY_BLENDS = [
  ["off", "Off"],
  ["over", "Over"],
  ["screen", "Screen"],
  ["multiply", "Multiply"],
  ["add", "Add"],
  ["difference", "Difference"],
];

function OverlayField({ snap, engine }) {
  const off = snap.overlayBlend === "off";
  return (
    <label className="field">
      Mandelbrot overlay
      <div className="overlay">
        <select aria-label="Mandelbrot blend" value={snap.overlayBlend} onChange={(event) => engine.setOverlayBlend(event.target.value)}>
          {OVERLAY_BLENDS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          aria-label="Mandelbrot opacity"
          value={off ? 0 : snap.overlay}
          disabled={snap.overlayBlend === "off"}
          onChange={(event) => engine.setOverlay(Number(event.target.value))}
        />
        <b>{off ? "Off" : `${Math.round((snap.overlay || 0) * 100)}%`}</b>
      </div>
    </label>
  );
}

function TouchHelp() {
  return (
    <ul className="keys touch-keys">
      <li><b>drag</b> pan · orbit in 3D</li>
      <li><b>pinch</b> zoom · fly in 3D</li>
      <li><b>twist</b> rotate</li>
      <li><b>hold</b> dive toward finger</li>
      <li><b>double tap</b> zoom in</li>
      <li><b>two-finger tap</b> zoom out</li>
    </ul>
  );
}

export function Controls({ snap, engine }) {
  if (!engine) return null;
  const touch = coarse();
  const mobile = mobileChrome();
  const stop = snap.stops[snap.selectedStop] || snap.stops[0];
  const helpRef = useRef(null);
  const algoRef = useRef(null);

  useEffect(() => {
    if (!snap.help) return undefined;
    const dismiss = (event) => {
      // Evaluate at tap time so a resize to the mobile sheet still dismisses help.
      if (!mobileChrome()) return;
      if (helpRef.current && !helpRef.current.contains(event.target)) engine.setHelp(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [snap.help, engine]);

  useEffect(() => {
    if (snap.custom) algoRef.current?.focus();
  }, [snap.custom]);

  return (
    <aside className="panel">
      <header className="title">
        <div>
          <p className="mark">Fractality</p>
          <h1>{snap.name}</h1>
        </div>
        <div className={snap.throttled ? "fps hot" : "fps"}>
          <strong>{snap.fps}</strong>
          <span>fps</span>
        </div>
        <button type="button" className="close" aria-label="Close panel" onClick={() => engine.setHidden(true)}>
          ×
        </button>
      </header>
      <p className="coords" title={snap.center ? `${snap.center[0]}\n${snap.center[1]}\nr ${snap.radius.toExponential(3)}` : undefined}>
        {coordsText(snap)}
      </p>
      <div
        className="livebar"
        style={{
          backgroundImage: snap.gradient,
          backgroundSize: "220% 100%",
          backgroundPositionX: `${(((snap.phase || 0) % 1) + 1) % 1 * 100}%`,
        }}
      />
      <p className="status">
        {snap.viewW}×{snap.viewH} · {snap.backend === "SVG" ? "vector" : snap.contIters > snap.iters ? `${Math.max(snap.iters, snap.contEscHi || 0).toLocaleString()} iters${snap.contDone ? "" : " and rising"}` : `${snap.iters} ${snap.family === "ray" ? "steps" : "iters"}`}
        {" · "}
        {snap.backend || "CPU"}
        {snap.antialiased ? " · antialiased" : ""}
        {snap.deep ? " · perturbation" : ""}
        {snap.throttled ? " · easing off, frames were slow" : ""}
        {snap.paused ? " · paused" : ""}
      </p>

      {snap.movie ? <MoviePanel movie={snap.movie} engine={engine} /> : null}
      {snap.movie?.exporting ? null : (
        <>
          {snap.custom ? (
            <label className="field">
              Algorithm
              <div className="algo-row">
                <input
                  ref={algoRef}
                  type="text"
                  className={snap.algorithmOk === false ? "algo bad" : "algo"}
                  value={snap.algorithm}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  aria-label="Custom fractal algorithm"
                  placeholder="z^2 + c"
                  onChange={(event) => engine.setAlgorithm(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      engine.exitCustom();
                    }
                  }}
                />
                <button type="button" className="algo-back" aria-label="Back to fractal list" onClick={() => engine.exitCustom()}>
                  ✕
                </button>
              </div>
              <span className="algo-hint">z and c, or x and y for the pointer. sin cos exp log sqrt conj re im abs</span>
            </label>
          ) : (
            <label className="field">
              Fractal
              <select
                value={snap.index}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "custom") engine.enterCustom();
                  else engine.setFractal(Number(value));
                }}
              >
                {snap.fractals.map((item) => (
                  <option key={item.name} value={item.index}>
                    {item.hotkey ? `${item.hotkey}  ` : ""}
                    {item.name}
                  </option>
                ))}
                <option value="custom">Custom</option>
              </select>
            </label>
          )}

          <div className="actions">
            <button type="button" aria-label="Previous fractal" onClick={() => engine.setFractal(snap.index - 1)}>◀</button>
            <button type="button" aria-label="Next fractal" onClick={() => engine.setFractal(snap.index + 1)}>▶</button>
            <button type="button" onClick={() => engine.setPalette(snap.paletteIndex + 1)}>Palette</button>
            {snap.family === "escape" || snap.id === "marble" ? <button type="button" onClick={() => engine.flyNext()}>Next place</button> : null}
            <button type="button" className={snap.paused ? "on" : ""} onClick={() => engine.togglePause()}>{snap.paused ? "Play" : "Pause"}</button>
            <button type="button" onClick={() => engine.fullscreen()}>Full screen</button>
            <button type="button" onClick={() => engine.savePng()}>Save image</button>
          </div>

          <div className="modes">
            {snap.modes.filter((mode) => {
              const c = snap.controls;
              if (!c) return true;
              if (mode.id === "julia") return c.julia;
              if (mode.id === "power") return c.power;
              if (mode.id === "bail") return c.bailout;
              if (mode.id === "rotate") return c.rotation;
              if (mode.id === "iters") return c.iterations;
              return true;
            }).map((mode) => (
              <button
                key={mode.id}
                type="button"
                className={mode.id === snap.mode ? "on" : ""}
                onClick={() => engine.setMode(mode.id)}
                title={`${mode.key} — ${mode.blurb}`}
              >
                <kbd>{mode.key}</kbd>
                {mode.label}
              </button>
            ))}
          </div>
          <p className="hint">
            {mobile || touch
              ? snap.family === "ray"
                ? "Drag to orbit, pinch or hold to fly toward the surface, double tap to hop closer."
                : "Drag to pan, pinch to zoom and twist to rotate, hold to dive, double tap to zoom in."
              : snap.family === "ray"
              ? `WASD flies, Q and E drop and rise, Z and C roll, Shift goes faster. Moves shrink as you near the surface. ${
                  snap.mode === "zoom"
                    ? "Drag to look, hold still to fly toward the cursor. Right-click backs away."
                    : snap.name.includes("Julia") || snap.name.includes("Hybrid") || snap.name.includes("Quaternion")
                    ? "Julia mode sets the constant; Extra blends or sets the third component. Shift-drag orbits."
                    : snap.id === "marble"
                    ? "Animate Angle Z/X with cyclic spin, or wave scale and offsets. N cycles levels."
                    : "Shift-drag or arrows orbit. R returns home."
                }`
              : snap.backend === "SVG"
                ? "Vector geometry — crisp at every zoom. Hold to zoom; Shift zooms out."
                : snap.mode === "zoom"
                ? "Hold to zoom in on the cursor. Shift zooms out. Right-click zooms out."
                : `${snap.modeBlurb}. Right-click zooms out. Wheel changes palette speed.`}
          </p>

          {snap.controls?.power ? (
            <Slider
              label={snap.powerLabel || "Power"}
              min={snap.powerMin ?? 1}
              max={snap.powerMax ?? 10}
              step={0.01}
              value={snap.power}
              onChange={(v) => engine.setPower(v)}
            />
          ) : null}
          {snap.controls?.iterations === false ? null : snap.autoIter ? (
            <Slider
              label="Iterations"
              min={-2}
              max={3}
              step={0.05}
              value={Math.log2(snap.iterMul || 1)}
              toField={(v) => 2 ** v}
              fromField={Math.log2}
              places={2}
              prefix="×"
              suffix={` · ${snap.iters}`}
              onChange={(v) => engine.setIterMul(2 ** v)}
            />
          ) : (
            <Slider
              label="Iterations"
              min={Math.log2(24)}
              max={Math.log2(snap.maxIter || 400)}
              step={0.01}
              value={Math.log2(Math.max(24, snap.iterBias))}
              toField={(v) => 2 ** v}
              fromField={Math.log2}
              places={0}
              onChange={(v) => engine.setIterBias(Math.round(2 ** v))}
            />
          )}
          {snap.controls?.iterations === false ? null : (
            <label className="check">
              <input type="checkbox" checked={snap.autoIter} onChange={(event) => engine.setAutoIter(event.target.checked)} />
              Auto iterations, rising with zoom (slider scales them)
            </label>
          )}
          <Slider label="Palette speed" min={-2} max={2} step={0.01} value={snap.paletteSpeed} onChange={(v) => engine.setPaletteSpeed(v)} />
          <Slider label="Color density" min={0.004} max={0.2} step={0.001} value={snap.density} onChange={(v) => engine.setDensity(v)} />
          {snap.controls?.rotation === false ? null : <Slider label="Rotation" min={-3.14} max={3.14} step={0.01} value={snap.rotation} onChange={(v) => engine.setRotation(v)} />}
          {snap.controls?.bailout === false ? null : <Slider label="Bailout" min={4} max={512} step={1} value={snap.bailout} onChange={(v) => engine.setBailout(v)} />}
          {snap.usesJulia && snap.id !== "marble" ? <JuliaPad snap={snap} engine={engine} /> : null}
          {snap.controls?.overlay ? <OverlayField snap={snap} engine={engine} /> : null}
          {snap.extraLabel ? (
            <Slider label={snap.extraLabel} min={snap.extraRange[0]} max={snap.extraRange[1]} step={0.01} value={snap.extra} onChange={(v) => engine.setExtra(v)} />
          ) : null}
          {snap.family === "ray"
            ? (snap.rayParams || []).map((param, index) => (
                <Slider
                  key={`${snap.id}-${param.id}`}
                  label={param.label}
                  min={param.min}
                  max={param.max}
                  step={param.step}
                  value={param.value}
                  onChange={(v) => engine.setRayParam(index, v)}
                />
              ))
            : null}
          {snap.id === "marble" && snap.fracShift ? <MarbleParams snap={snap} engine={engine} /> : null}
          <Slider label="Detail" min={0.45} max={1} step={0.01} value={snap.detail} onChange={(v) => engine.setDetail(v)} />

          {snap.family === "ray" ? (
            <label className="field">
              3D shading <kbd>`</kbd>
              <select value={snap.shade3d} onChange={(event) => engine.setShade3d(event.target.value)}>
                {(snap.shadeModes || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="field">
              Gradient mode <kbd>`</kbd>
              <select value={snap.colorMode} onChange={(event) => engine.setColorMode(Number(event.target.value))}>
                {(snap.colorModes || []).map((item, index) => (
                  <option key={item.id} value={index}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {snap.controls?.distance === false ? null : (
            <label className="check">
              <input type="checkbox" checked={!!snap.deRelief} onChange={(event) => engine.setDeRelief(event.target.checked)} />
              Distance relief: 3D light and boundary filaments on any mode
            </label>
          )}
          <div className="chips">
            {snap.palettes.map((item) => (
              <button key={item.name} type="button" className={item.index === snap.paletteIndex ? "on" : ""} onClick={() => engine.setPalette(item.index)}>
                {item.name}
              </button>
            ))}
          </div>
          <div
            className="gradient"
            style={{ background: snap.gradient }}
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const t = (event.clientX - rect.left) / rect.width;
              if (event.target === event.currentTarget) engine.addStop(t);
            }}
          >
            {snap.stops.map((stopItem, index) => (
              <button
                key={`${stopItem.color}-${index}`}
                type="button"
                className={index === snap.selectedStop ? "stop on" : "stop"}
                style={{ left: `${stopItem.t * 100}%`, background: stopItem.color }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  engine.selectStop(index);
                  const bar = event.currentTarget.parentElement.getBoundingClientRect();
                  const move = (ev) => engine.moveStop(index, (ev.clientX - bar.left) / bar.width);
                  const up = () => {
                    window.removeEventListener("pointermove", move);
                    window.removeEventListener("pointerup", up);
                  };
                  window.addEventListener("pointermove", move);
                  window.addEventListener("pointerup", up);
                }}
              />
            ))}
          </div>
          <div className="row">
            <input type="color" value={stop?.color || "#ffffff"} onChange={(event) => engine.setStopColor(snap.selectedStop, event.target.value)} />
            <button type="button" onClick={() => engine.removeStop(snap.selectedStop)}>
              Remove stop
            </button>
            <button type="button" onClick={() => engine.randomize()}>
              Random
            </button>
          </div>

          <div className="toggles">
            <button type="button" className={snap.animatePalette ? "on" : ""} onClick={() => engine.setAnimatePalette(!snap.animatePalette)}>
              L palette drift
            </button>
            <button type="button" className={snap.breathe ? "on" : ""} onClick={() => engine.setBreathe(!snap.breathe)}>
              Y power breathe
            </button>
            <button type="button" className={snap.colorInterior ? "on" : ""} onClick={() => engine.setColorInterior(!snap.colorInterior)}>
              D color the lake
            </button>
            <button type="button" onClick={() => engine.cycleBeat()}>
              K beat {["off", "color", "color + zoom"][snap.beatMode]}
            </button>
            <button type="button" onClick={() => engine.toggleMic()}>
              M {snap.audioOn ? "stop audio" : "mic"}
            </button>
            <button type="button" onClick={() => engine.resetView()}>
              R reset
            </button>
          </div>
          <div className="meter" title={snap.audioLabel}>
            <i style={{ height: `${Math.round(snap.bass * 100)}%` }} />
            <i style={{ height: `${Math.round(snap.mid * 100)}%` }} />
            <i style={{ height: `${Math.round(snap.high * 100)}%` }} />
            <span>{snap.audioLabel}{snap.bpm ? ` · ${Math.round(snap.bpm)} bpm` : ""}</span>
          </div>
          <p className="hint">Drop a song anywhere. Beat color is free. Beat zoom recomputes the set, so it stays on the cool preview.</p>

          <details ref={helpRef} open={snap.help} onToggle={(event) => engine.setHelp(event.currentTarget.open)}>
            <summary>{mobile || touch ? "Touch gestures" : "Keys, including while this panel is hidden"}</summary>
            {mobile || touch ? <TouchHelp /> : null}
            <ul className="keys desk-keys">
              <li><kbd>H</kbd> hide panel</li>
              <li><kbd>1</kbd>-<kbd>0</kbd> fractals</li>
              <li><kbd>[</kbd><kbd>]</kbd> cycle fractal</li>
              <li><kbd>,</kbd><kbd>.</kbd> palettes</li>
              <li><kbd>wheel</kbd> palette speed</li>
              <li><kbd>Z</kbd> hold zoom in 2D</li>
              <li><kbd>arrows</kbd> pan</li>
              <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly in 3D</li>
              <li><kbd>Q</kbd><kbd>E</kbd> down, up in 3D</li>
              <li><kbd>Z</kbd><kbd>C</kbd> roll in 3D</li>
              <li><kbd>drag</kbd> look in 3D</li>
              <li><kbd>-</kbd><kbd>=</kbd> zoom</li>
              <li><kbd>J</kbd> Julia of this point</li>
              <li><kbd>N</kbd> next place</li>
              <li><kbd>Space</kbd> pause</li>
              <li><kbd>F</kbd> fullscreen</li>
              <li><kbd>S</kbd> save png in 2D</li>
              <li><kbd>\</kbd> random gradient</li>
              <li><kbd>`</kbd> cycle gradient mode</li>
              <li><kbd>shift</kbd> arrows edit stops</li>
              <li><kbd>Enter</kbd> add keyframe</li>
              <li><kbd>/</kbd> play movie</li>
            </ul>
          </details>
          <p className="foot">Crosshair zooms on press. The picture is drawn on the CPU, and a GPU pass joins in only when that browser can compile it. Palette drift keeps moving even while the set is still.</p>
        </>
      )}
    </aside>
  );
}
