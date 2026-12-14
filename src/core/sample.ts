import { newId } from './ids';
import type { EasingName, EffectClip, Keyframe, Project, PropName, PropValue, SceneNode } from './types';
import { defaultBase } from './types';

function keys(...steps: [number, PropValue, EasingName?][]): Keyframe[] {
  return steps.map(([time, value, easing]) => ({ id: newId('k'), time, value, easing: easing ?? 'easeInOut' }));
}

/** Marks a node's keyframes as one effect bar, as if a preset had made them. */
function asEffect(node: SceneNode, presetId: string, label: string): SceneNode {
  const clip: EffectClip = {
    id: newId('fx'),
    presetId,
    label,
    keys: (Object.entries(node.tracks) as [PropName, Keyframe[]][]).flatMap(([prop, ks]) => ks.map((k) => ({ prop, keyId: k.id }))),
  };
  return { ...node, effects: [clip] };
}

/** The fox logo intro shown on first launch, so there is something to play right away. */
export function sampleProject(): Project {
  const earLeft: SceneNode = {
    id: newId(), name: 'ear-left', type: 'path',
    base: defaultBase({ fill: '#f97316' }), anchor: { x: 90, y: 60 },
    geom: { d: 'M60 84 L74 26 L108 70 Z' },
    tracks: { opacity: keys([0.3, 0, 'easeOut'], [0.9, 1]) },
  };
  const earRight: SceneNode = {
    id: newId(), name: 'ear-right', type: 'path',
    base: defaultBase({ fill: '#f97316' }), anchor: { x: 150, y: 60 },
    geom: { d: 'M132 70 L166 26 L180 84 Z' },
    tracks: { opacity: keys([0.45, 0, 'easeOut'], [1.05, 1]) },
  };
  const head: SceneNode = {
    id: newId(), name: 'fox-head', type: 'path',
    base: defaultBase({ stroke: '#1c1917', strokeWidth: 5 }), anchor: { x: 120, y: 132 },
    geom: { d: 'M60 84 L120 66 L180 84 L168 144 L120 198 L72 144 Z' },
    tracks: { draw: keys([0, 0, 'easeOut'], [1.2, 1]) },
  };
  const eyeL: SceneNode = {
    id: newId(), name: 'eye-left', type: 'ellipse',
    base: defaultBase({ fill: '#1c1917' }), anchor: { x: 98, y: 118 },
    geom: { cx: 98, cy: 118, rx: 6, ry: 6 },
    tracks: { scale: keys([1.2, 0, 'easeOut'], [1.4, 1.15], [1.55, 1]) },
  };
  const eyeR: SceneNode = {
    id: newId(), name: 'eye-right', type: 'ellipse',
    base: defaultBase({ fill: '#1c1917' }), anchor: { x: 142, y: 118 },
    geom: { cx: 142, cy: 118, rx: 6, ry: 6 },
    tracks: { scale: keys([1.3, 0, 'easeOut'], [1.5, 1.15], [1.65, 1]) },
  };
  const logo: SceneNode = {
    id: newId(), name: 'logo', type: 'group',
    base: defaultBase({ x: 280, y: 40 }), anchor: { x: 120, y: 112 },
    geom: {}, tracks: {},
    children: [asEffect(earLeft, 'fadeIn', 'Fade in'), asEffect(earRight, 'fadeIn', 'Fade in'), asEffect(head, 'drawOn', 'Draw on'), asEffect(eyeL, 'pop', 'Pop'), asEffect(eyeR, 'pop', 'Pop')],
  };
  const wordmark: SceneNode = {
    id: newId(), name: 'wordmark', type: 'text',
    base: defaultBase({ fill: '#1c1917', y: 0 }), anchor: { x: 400, y: 312 },
    geom: { text: 'menagori', x: 400, y: 330, fontSize: 56, fontWeight: 700, letterSpacing: 8, textAnchor: 'middle', fontFamily: 'Inter, system-ui, sans-serif' },
    tracks: {
      opacity: keys([1.6, 0, 'easeOut'], [2.2, 1]),
      y: keys([1.6, 30, 'easeOut'], [2.3, 0]),
    },
  };
  const tagline: SceneNode = {
    id: newId(), name: 'tagline', type: 'text',
    base: defaultBase({ fill: '#78716c' }), anchor: { x: 400, y: 366 },
    geom: { text: 'A vectory factory', x: 400, y: 372, fontSize: 20, fontWeight: 400, letterSpacing: 2, textAnchor: 'middle', fontFamily: 'Inter, system-ui, sans-serif' },
    tracks: { opacity: keys([2.2, 0, 'easeOut'], [2.8, 1]) },
  };
  return {
    format: 'menagori', version: 1, name: 'fox-logo-intro', mode: 'animated',
    width: 800, height: 450, fps: 30, duration: 3, background: '#ffffff',
    nodes: [logo, asEffect(wordmark, 'slideUp', 'Slide up'), asEffect(tagline, 'fadeIn', 'Fade in')],
  };
}

export function emptyProject(): Project {
  return {
    format: 'menagori', version: 1, name: 'untitled', mode: 'still',
    width: 800, height: 450, fps: 30, duration: 3, background: '#ffffff',
    nodes: [],
  };
}
