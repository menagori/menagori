// A small looping picture of each tool at work, for the tool showcase (ui/ToolShowcase.tsx).
// Plain SVG with SMIL animations (3 s loops, no script), so dozens can run at once. With
// "reduce motion" on they stop on a frame that shows the result.

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const DUR = '3s';
const INK = '#44403c', ACCENT = '#ea580c', SOFT = '#fdba74', TINT = '#fed7aa', GUIDE = '#a8a29e';

/**
 * The mouse pointer, moved through `values` ("x,y;x,y…") at `times`, or along `path` (the same
 * path a line is drawn on, so the pointer stays on the line's tip) from start to end between
 * `from` and `to`. calcMode is linear everywhere: animateMotion's default (paced) ignores
 * keyTimes, and the pointer would drift through the loop out of step with what it draws.
 */
function Cursor(props: { values: string; times: string } | { path: string; from: number; to: number }) {
  return (
    <g>
      <path d="M0 0V11.5L3.2 8.6L5.6 13.6L7.6 12.7L5.3 7.8H9.6Z" fill="#1c1917" stroke="#fff" strokeWidth="0.9" strokeLinejoin="round" />
      {'path' in props
        ? <animateMotion dur={DUR} repeatCount="indefinite" calcMode="linear" path={props.path} keyPoints="0;0;1;1" keyTimes={`0;${props.from};${props.to};1`} />
        : <animateMotion dur={DUR} repeatCount="indefinite" calcMode="linear" values={props.values} keyTimes={props.times} />}
    </g>
  );
}
/** Shown only between two moments (0–1 of the loop). */
function Between({ from, to }: { from: number; to: number }) {
  return <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" calcMode="discrete" values="0;1;0" keyTimes={`0;${from};${to}`} />;
}
/** Draws a path along its length between two moments (0–1 of the loop). */
function Draw({ from, to }: { from: number; to: number }) {
  return <animate attributeName="stroke-dashoffset" dur={DUR} repeatCount="indefinite" values="100;100;0;0" keyTimes={`0;${from};${to};1`} />;
}
/** Fades in (or out with `out`) between two moments. */
function Fade({ from, to, out }: { from: number; to: number; out?: boolean }) {
  return <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values={out ? '1;1;0;0' : '0;0;1;1'} keyTimes={`0;${from};${to};1`} />;
}
const stroke = (w = 3, color = INK) => ({ fill: 'none', stroke: color, strokeWidth: w, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });
const drawn = { pathLength: 100, strokeDasharray: 100 };
const PENCIL_WIGGLE = 'M20 62c6-12 10-2 16-8s9-12 15-6 10 6 16-2 10-10 16-6 8 10 15 4 10-12 16-8 8 6 14 0';
const HAND_WOBBLE = 'M30 66c10-8 14 2 24-6s12-8 22-10 12-10 22-10 12-6 22-10';

const DEMOS: Record<string, ReactNode> = {
  select: (
    <>
      <g>
        <rect x="20" y="32" width="38" height="30" rx="5" fill={ACCENT} />
        <rect x="16" y="28" width="46" height="38" fill="none" stroke={ACCENT} strokeWidth="1" strokeDasharray="3 2" />
        {[[16, 28], [62, 28], [16, 66], [62, 66]].map(([x, y]) => <rect key={`${x}${y}`} x={x - 2} y={y - 2} width="4" height="4" fill="#fff" stroke={ACCENT} />)}
        <animateTransform attributeName="transform" type="translate" dur={DUR} repeatCount="indefinite" values="0 0;0 0;76 0;76 0;0 0" keyTimes="0;.2;.6;.85;1" />
      </g>
      <Cursor values="39,47;39,47;115,47;115,47;39,47" times="0;.2;.6;.85;1" />
    </>
  ),
  direct: (
    <>
      <polygon points="40,28 92,28 92,72 40,72" fill={TINT} stroke={INK} strokeWidth="2">
        <animate attributeName="points" dur={DUR} repeatCount="indefinite" values="40,28 92,28 92,72 40,72;40,28 92,28 92,72 40,72;40,28 126,14 92,72 40,72;40,28 126,14 92,72 40,72;40,28 92,28 92,72 40,72" keyTimes="0;.2;.6;.85;1" />
      </polygon>
      {[[40, 28], [92, 72], [40, 72]].map(([x, y]) => <rect key={`${x}${y}`} x={x - 2.5} y={y - 2.5} width="5" height="5" fill="#fff" stroke={INK} />)}
      <rect width="6" height="6" fill={ACCENT}>
        <animateMotion dur={DUR} repeatCount="indefinite" calcMode="linear" values="89,25;89,25;123,11;123,11;89,25" keyTimes="0;.2;.6;.85;1" />
      </rect>
      <Cursor values="92,28;92,28;126,14;126,14;92,28" times="0;.2;.6;.85;1" />
    </>
  ),
  pen: (
    <>
      {/* Click a point; a preview line follows the pointer to the next; click and drag there bends
          the curve by its handle; the next preview is curved by that handle; click to end. */}
      <path {...stroke(1.2, GUIDE)} strokeDasharray="3 2" opacity="0">
        <animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M24 70L24 70;M24 70L24 70;M24 70L108 52;M24 70L108 52" keyTimes="0;.1;.35;1" />
        <Between from={0.1} to={0.35} />
      </path>
      <path {...stroke(1.2, GUIDE)} strokeDasharray="3 2" opacity="0">
        <animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M108 52C126 70 126 70 126 70;M108 52C126 70 126 70 126 70;M108 52C126 70 136 30 136 30;M108 52C126 70 136 30 136 30" keyTimes="0;.55;.72;1" />
        <Between from={0.55} to={0.72} />
      </path>
      <path {...stroke(3)} opacity="0">
        <animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M24 70C44 14 108 52 108 52;M24 70C44 14 108 52 108 52;M24 70C44 14 90 34 108 52;M24 70C44 14 90 34 108 52" keyTimes="0;.38;.52;1" />
        <Between from={0.35} to={1} />
      </path>
      <path d="M108 52C126 70 136 30 136 30" {...stroke(3)} opacity="0"><Between from={0.72} to={1} /></path>
      <path stroke={ACCENT} strokeWidth="1" opacity="0">
        <animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M108 52L108 52;M108 52L108 52;M90 34L126 70;M90 34L126 70" keyTimes="0;.38;.52;1" />
        <Between from={0.38} to={0.72} />
      </path>
      {[[24, 70, 0.1], [108, 52, 0.35], [136, 30, 0.72]].map(([x, y, t]) => (
        <rect key={x} x={x - 3} y={y - 3} width="6" height="6" fill="#fff" stroke={ACCENT} strokeWidth="1.5" opacity="0"><Between from={t} to={1} /></rect>
      ))}
      <Cursor values="24,70;24,70;108,52;108,52;126,70;126,70;136,30;136,30" times="0;.1;.35;.38;.52;.55;.72;1" />
    </>
  ),
  pencil: (
    <>
      <path d={PENCIL_WIGGLE} {...stroke(2.5, GUIDE)} {...drawn}>
        <Draw from={0.05} to={0.5} /><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="1;1;0;0" keyTimes="0;.55;.7;1" />
      </path>
      <path d="M20 62C50 36 96 60 128 36" {...stroke(3)}><Fade from={0.55} to={0.7} /></path>
      <Cursor path={PENCIL_WIGGLE} from={0.05} to={0.5} />
    </>
  ),
  erase: (
    <>
      {/* The cut is the eraser's whole circle (radius 10) swept from 62 to 100. */}
      <mask id="demo-erase" maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="96"><rect width="160" height="96" fill="#fff" /><rect x="52" y="30" width="0" height="36" fill="#000"><animate attributeName="width" dur={DUR} repeatCount="indefinite" values="0;0;20;58;58" keyTimes="0;.25;.25;.7;1" /></rect></mask>
      <path d="M18 48H142" {...stroke(6)} mask="url(#demo-erase)" />
      <circle r="10" fill="none" stroke={ACCENT} strokeWidth="1.5" strokeDasharray="3 2"><animateMotion dur={DUR} repeatCount="indefinite" calcMode="linear" values="62,48;62,48;100,48;100,48" keyTimes="0;.25;.7;1" /></circle>
      <Cursor values="62,48;62,48;100,48;100,48" times="0;.25;.7;1" />
    </>
  ),
  fill: (
    <>
      {/* A click fills one area, then a drag across the other two fills them as one shape. */}
      <rect x="22" y="22" width="38" height="52" fill={SOFT} opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1" keyTimes="0;.22;.26;1" /></rect>
      <path d="M60 22H138V74H60Z" fill={ACCENT} opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1" keyTimes="0;.78;.82;1" /></path>
      <path d="M22 22H138V74H22ZM60 22V74M99 22V71" {...stroke(3)} />
      <path d="M72 48H128" {...stroke(1.5, GUIDE)} strokeDasharray="3 3" opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1;0;0" keyTimes="0;.45;.5;.78;.82;1" /></path>
      <Cursor values="40,48;40,48;40,48;72,48;128,48;128,48" times="0;.15;.4;.5;.78;1" />
    </>
  ),
  width: (
    <>
      <path fill={INK}>
        <animate attributeName="d" dur={DUR} repeatCount="indefinite" keyTimes="0;.2;.6;.85;1"
          values="M20 46C60 46 100 46 140 46L140 50C100 50 60 50 20 50Z;M20 46C60 46 100 46 140 46L140 50C100 50 60 50 20 50Z;M20 47C60 30 100 30 140 47L140 49C100 66 60 66 20 49Z;M20 47C60 30 100 30 140 47L140 49C100 66 60 66 20 49Z;M20 46C60 46 100 46 140 46L140 50C100 50 60 50 20 50Z" />
      </path>
      <circle r="3.5" fill="#fff" stroke={ACCENT} strokeWidth="1.5"><animateMotion dur={DUR} repeatCount="indefinite" calcMode="linear" values="80,46;80,46;80,35;80,35;80,46" keyTimes="0;.2;.6;.85;1" /></circle>
      <Cursor values="80,46;80,46;80,35;80,35;80,46" times="0;.2;.6;.85;1" />
    </>
  ),
  shape: (
    <>
      <rect x="22" y="22" width="0" height="0" rx="4" fill={ACCENT}>
        <animate attributeName="width" dur={DUR} repeatCount="indefinite" values="0;0;56;56" keyTimes="0;.1;.45;1" />
        <animate attributeName="height" dur={DUR} repeatCount="indefinite" values="0;0;46;46" keyTimes="0;.1;.45;1" />
      </rect>
      <circle cx="116" cy="45" r="0" fill={SOFT} stroke={INK} strokeWidth="2">
        <animate attributeName="r" dur={DUR} repeatCount="indefinite" values="0;0;22;22" keyTimes="0;.55;.85;1" />
      </circle>
      <Cursor values="22,22;22,22;78,68;116,45;138,45;138,45" times="0;.1;.45;.55;.85;1" />
    </>
  ),
  text: (
    <>
      <clipPath id="demo-text"><rect x="20" y="20" height="56" width="0"><animate attributeName="width" dur={DUR} repeatCount="indefinite" calcMode="discrete" values="0;0;24;46;60;74;100;100" keyTimes="0;.1;.2;.3;.4;.5;.6;1" /></rect></clipPath>
      <text x="24" y="60" fontSize="30" fontWeight="700" fill={INK} fontFamily="Inter, system-ui, sans-serif" clipPath="url(#demo-text)">Hello</text>
      <rect y="34" width="2" height="32" fill={ACCENT}>
        <animate attributeName="x" dur={DUR} repeatCount="indefinite" calcMode="discrete" values="22;22;44;66;80;94;120;120" keyTimes="0;.1;.2;.3;.4;.5;.6;1" />
        <animate attributeName="opacity" dur="0.8s" repeatCount="indefinite" values="1;0;1" />
      </rect>
    </>
  ),
  builder: (
    <>
      <g><Fade from={0.55} to={0.7} out />
        <circle cx="62" cy="48" r="24" fill={TINT} stroke={INK} strokeWidth="2" />
        <circle cx="98" cy="48" r="24" fill={SOFT} stroke={INK} strokeWidth="2" fillOpacity="0.85" />
      </g>
      <path d="M80 32.13A24 24 0 1 0 80 63.87A24 24 0 1 0 80 32.13Z" fill={ACCENT} stroke={INK} strokeWidth="2"><Fade from={0.55} to={0.7} /></path>
      <path d="M46 48H114" {...stroke(1.5, ACCENT)} strokeDasharray="3 3" opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1;0;0" keyTimes="0;.15;.2;.5;.55;1" /></path>
      <Cursor values="46,48;46,48;114,48;114,48" times="0;.15;.5;1" />
    </>
  ),
  style: (
    <>
      <circle cx="44" cy="48" r="20" fill={ACCENT} />
      <rect x="92" y="28" width="40" height="40" rx="4" fill="#d6d3d1" stroke="#d6d3d1" strokeWidth="2">
        <animate attributeName="fill" dur={DUR} repeatCount="indefinite" calcMode="discrete" values="#d6d3d1;#d6d3d1;#ea580c;#ea580c" keyTimes="0;.62;.62;1" />
      </rect>
      <circle cx="44" cy="48" r="20" fill="none" stroke={ACCENT} strokeWidth="2" opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;.9;0;0" keyTimes="0;.28;.3;.45;1" /><animate attributeName="r" dur={DUR} repeatCount="indefinite" values="20;20;20;30;30" keyTimes="0;.28;.3;.45;1" /></circle>
      <Cursor values="40,46;44,48;44,48;112,48;112,48" times="0;.2;.35;.6;1" />
    </>
  ),
  lowpoly: (
    <>
      {[
        ['30,70 60,24 74,62', '#fdba74', 0.1], ['60,24 104,30 74,62', '#fb923c', 0.25], ['74,62 104,30 120,70', '#ea580c', 0.4],
        ['30,70 74,62 80,80', '#fed7aa', 0.55], ['74,62 120,70 80,80', '#c2410c', 0.7],
      ].map(([pts, fill, t]) => (
        <polygon key={pts as string} points={pts as string} fill={fill as string} stroke="#fff" strokeWidth="1" strokeLinejoin="round"><Fade from={t as number} to={(t as number) + 0.06} /></polygon>
      ))}
      {[[30, 70], [60, 24], [104, 30], [74, 62], [120, 70], [80, 80]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.5" fill="#fff" stroke={INK} strokeWidth="1" />)}
      <Cursor values="74,62;104,30;120,70;80,80;80,80" times="0;.25;.4;.7;1" />
    </>
  ),
  pose: (
    <>
      <circle cx="50" cy="60" r="5" fill={INK} />
      <g>
        <animateTransform attributeName="transform" type="rotate" dur={DUR} repeatCount="indefinite" values="-10 50 60;-10 50 60;-55 50 60;-55 50 60;-10 50 60" keyTimes="0;.2;.6;.85;1" />
        <path d="M50 60H86" {...stroke(7, ACCENT)} />
        <g>
          <animateTransform attributeName="transform" type="rotate" dur={DUR} repeatCount="indefinite" values="10 86 60;10 86 60;70 86 60;70 86 60;10 86 60" keyTimes="0;.2;.6;.85;1" />
          <path d="M86 60H118" {...stroke(6, SOFT)} />
          <circle cx="86" cy="60" r="4" fill="#fff" stroke={INK} strokeWidth="1.5" />
          <circle cx="121" cy="60" r="5" fill="#fff" stroke={ACCENT} strokeWidth="2" />
        </g>
      </g>
    </>
  ),
  motion: (
    <>
      <path d="M22 70C52 6 96 92 138 26" {...stroke(1.5, ACCENT)} strokeDasharray="4 3" />
      <path d="M22 70C52 6 96 92 138 26" {...stroke(4, '#fff')} {...drawn}>
        {/* A negative offset uncovers it from its start, where the pointer begins. */}
        <animate attributeName="stroke-dashoffset" dur={DUR} repeatCount="indefinite" values="0;0;-100;-100" keyTimes="0;.05;.45;1" />
      </path>
      <circle r="8" fill={INK}>
        <animateMotion dur={DUR} repeatCount="indefinite" path="M22 70C52 6 96 92 138 26" keyPoints="0;0;1;1" keyTimes="0;.5;.9;1" calcMode="linear" />
      </circle>
      <g><Fade from={0.45} to={0.5} out /><Cursor path="M22 70C52 6 96 92 138 26" from={0.05} to={0.45} /></g>
    </>
  ),
  motiontool: (
    <>
      <rect x="14" y="76" width="132" height="10" rx="3" fill="#f5f5f4" stroke="#e7e5e4" />
      <rect x="40" y="76" width="0" height="10" rx="3" fill={ACCENT} opacity="0.35"><animate attributeName="width" dur={DUR} repeatCount="indefinite" values="0;0;80;80" keyTimes="0;.05;.3;1" /></rect>
      <circle cy="42" r="10" fill={ACCENT}>
        <animate attributeName="cx" dur={DUR} repeatCount="indefinite" values="30;30;30;138;118;128;123;125;125" keyTimes="0;.3;.38;.62;.7;.77;.83;.88;1" />
      </circle>
      <circle cy="42" r="10" fill="none" stroke={GUIDE} strokeDasharray="2 2"><animate attributeName="cx" dur={DUR} repeatCount="indefinite" values="30;30;30;125;125" keyTimes="0;.3;.38;.62;1" /></circle>
      <g><Fade from={0.3} to={0.36} out /><Cursor values="40,81;40,81;120,81;120,81" times="0;.05;.3;1" /></g>
    </>
  ),
  assistant: (
    <>
      <path d="M14 74L146 22" stroke={GUIDE} strokeWidth="1.2" strokeDasharray="5 3" />
      <path d={HAND_WOBBLE} {...stroke(1.5, GUIDE)} strokeDasharray="1.5 3" opacity="0.8" />
      <path d="M30.6 67.5L120.8 31.9" {...stroke(3)} {...drawn}><Draw from={0.1} to={0.6} /></path>
      <Cursor path={HAND_WOBBLE} from={0.1} to={0.6} />
    </>
  ),
  polish: (
    <>
      <path d="M32 78V34" {...stroke(3)}><animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M32 78V34;M32 78V34;M32 78V22;M32 78V22" keyTimes="0;.55;.7;1" /></path>
      <path d="M40 22H134" {...stroke(3)}><animate attributeName="d" dur={DUR} repeatCount="indefinite" values="M40 22H134;M40 22H134;M32 22H134;M32 22H134" keyTimes="0;.55;.7;1" /></path>
      <ellipse cx="38" cy="28" rx="22" ry="18" fill={ACCENT} fillOpacity="0.08" stroke={ACCENT} strokeWidth="1.2" {...drawn}>
        <animate attributeName="stroke-dashoffset" dur={DUR} repeatCount="indefinite" values="100;100;0;0" keyTimes="0;.1;.45;1" />
      </ellipse>
      <circle cx="32" cy="22" r="5" fill="none" stroke="#16a34a" strokeWidth="1.5" opacity="0"><animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;0;0" keyTimes="0;.6;.7;.85;1" /></circle>
    </>
  ),
  area: (
    <>
      <clipPath id="demo-area"><circle cx="80" cy="48" r="30" /></clipPath>
      <circle cx="80" cy="48" r="30" fill={ACCENT} fillOpacity="0.08" stroke={ACCENT} strokeWidth="1.2" strokeDasharray="4 3" />
      <path d="M8 70C36 10 64 88 92 26S134 78 154 34" {...stroke(1.5, GUIDE)} strokeDasharray="1.5 3" />
      <path d="M8 70C36 10 64 88 92 26S134 78 154 34" {...stroke(3)} {...drawn} clipPath="url(#demo-area)"><Draw from={0.1} to={0.7} /></path>
      <Cursor path="M8 70C36 10 64 88 92 26S134 78 154 34" from={0.1} to={0.7} />
    </>
  ),
};

/** The demo for a tool (nothing for tools without one, such as your own polish tools). */
export function ToolDemo({ id }: { id: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Still, on a moment that shows what the tool made.
    svg.pauseAnimations();
    svg.setCurrentTime(2.5);
  }, []);
  const demo = DEMOS[id];
  if (!demo) return null;
  // Mask and clip ids inside the demos are fixed: only one showcase is open at a time.
  return (
    <svg ref={ref} className="tool-demo" viewBox="0 0 160 96" aria-hidden="true">
      <rect width="160" height="96" fill="#fff" />
      {demo}
    </svg>
  );
}
export const hasToolDemo = (id: string) => id in DEMOS;
