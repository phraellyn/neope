<script setup>
import { useId } from 'vue'

const props = defineProps({ fruit: { type: String, required: true } })
const id = useId()
// Coordenadas en la lámina original de 1261 × 1247. El hombro queda
// detrás del cuerpo, así la costura no se abre al girar el brazo.
const puppets = {
  blueberry: {
    view: '20 0 610 610',
    body: 'M40 0H531V235L515 272L501 406L520 610H40Z',
    arm: 'M505 322L520 310V245H605V340L511 387L502 371Z',
    shoulder: [511, 350], eyes: [[255, 254], [405, 254]], mouth: [330, 293],
  },
  apple: {
    view: '590 0 610 610',
    body: 'M696 0H1140V610H714L730 404L715 269Z',
    arm: 'M634 270H714L718 325L733 355L728 398L634 342Z',
    shoulder: [723, 365], eyes: [[833, 261], [994, 260]], mouth: [915, 300],
  },
  lemon: {
    view: '20 610 610 610',
    body: 'M80 615H566V1220H80Z',
    eyes: [[241, 865], [413, 865]], mouth: [330, 897],
  },
  strawberry: {
    view: '590 610 610 610',
    body: 'M710 615H1160V1220H710L731 1000L726 892Z',
    arm: 'M621 830H721L741 921V1000L621 896Z',
    shoulder: [731, 952], eyes: [[836, 860], [1005, 858]], mouth: [919, 897],
  },
}
const bati = puppets[props.fruit]
const laughing = props.fruit === 'blueberry'
const leftHand = props.fruit !== 'blueberry'
</script>

<template>
  <svg :viewBox="bati.view" class="bati" :class="fruit" aria-hidden="true">
    <defs>
      <image :id="id" href="/batis/batis.png" width="1261" height="1247" />
      <clipPath :id="id + '-body'"><path :d="bati.body" /></clipPath>
      <clipPath v-if="bati.arm" :id="id + '-arm'"><path :d="bati.arm" /></clipPath>
      <clipPath :id="id + '-eye'"><rect x="-36" y="-33" width="72" height="66" rx="14" /></clipPath>
      <clipPath :id="id + '-mouth'"><ellipse rx="38" ry="26" /></clipPath>
    </defs>
    <g v-if="bati.arm" :transform="`translate(${bati.shoulder})`">
      <g class="wave" :class="{ left: leftHand }">
        <g :transform="`translate(${-bati.shoulder[0]} ${-bati.shoulder[1]})`" :clip-path="`url(#${id}-arm)`">
          <use :href="'#' + id" />
        </g>
      </g>
    </g>
    <g :clip-path="`url(#${id}-body)`"><use :href="'#' + id" /></g>

    <!-- El tejido sobre cada ojo rellena el hueco al cerrar el párpado. -->
    <g v-for="([x, y], i) in bati.eyes" :key="i" :transform="`translate(${x} ${y})`">
      <g :clip-path="`url(#${id}-eye)`"><use :href="'#' + id" :x="-bati.mouth[0]" :y="38 - y" /></g>
      <g :class="i ? 'wink' : 'blink'">
        <g v-if="!laughing" :clip-path="`url(#${id}-eye)`">
          <use :href="'#' + id" :x="-x" :y="-y" />
        </g>
        <g v-else>
          <ellipse rx="21" ry="26" fill="#171521" />
          <circle cx="4" cy="-9" r="9" fill="#fff" />
          <circle cx="-8" cy="10" r="4" fill="#fff" />
        </g>
      </g>
      <path :class="i ? 'wink lid' : 'blink lid'" d="M-25 7Q0 -20 25 7" fill="none"
        stroke="#211922" stroke-linecap="round" stroke-width="9" />
    </g>
    <g :transform="`translate(${bati.mouth})`">
      <g :clip-path="`url(#${id}-mouth)`"><use :href="'#' + id" :x="-bati.mouth[0]" :y="63 - bati.mouth[1]" /></g>
      <g class="laugh">
        <path d="M-28 -10Q0 3 28 -10Q23 22 0 22T-28 -10" fill="#41172c" />
        <path d="M-19 10Q0 -2 19 10Q0 30 -19 10" fill="#ff798e" />
      </g>
      <path d="M-28 -10Q0 3 28 -10" fill="none" stroke="#291823" stroke-linecap="round" stroke-width="7" />
    </g>
  </svg>
</template>

<style scoped>
.bati { display: block; width: 100%; overflow: visible; }
.wave { --out: 22deg; --in: -16deg; animation: wave .48s ease-in-out var(--gesture-delay, .5s) 4; }
.wave.left { --out: -19deg; --in: 18deg; }
.strawberry .wave { animation-duration: .7s; }
.blink, .wink { animation: blink 3.2s var(--gesture-delay, .5s) both; }
.wink { animation-name: wink; }
.lid { animation-direction: normal; animation-timing-function: steps(1); animation-name: eyelid; }
.wink.lid { animation-name: wink-lid; }
.blueberry .blink, .blueberry .wink { animation-name: happy; }
.blueberry .lid { animation-name: happy-lid; }
.laugh { transform-origin: 0 -7px; animation: laugh 2.4s var(--gesture-delay, .5s) both; }
.strawberry .laugh { animation-duration: 3.5s; }
@keyframes wave {
  0%, 100% { transform: rotate(0); }
  28% { transform: rotate(var(--out)); }
  72% { transform: rotate(var(--in)); }
}
@keyframes blink {
  0%, 55%, 62%, 100% { transform: scaleY(1); }
  58%, 59% { transform: scaleY(0); }
}
@keyframes eyelid { 0%, 60% { opacity: 0; } 57% { opacity: 1; } }
@keyframes wink {
  0%, 10%, 29%, 55%, 62%, 100% { transform: scaleY(1); }
  13%, 26%, 58%, 59% { transform: scaleY(0); }
}
@keyframes wink-lid { 0%, 27%, 60% { opacity: 0; } 12%, 57% { opacity: 1; } }
@keyframes happy {
  0%, 12%, 37%, 56%, 100% { transform: scaleY(0); }
  15%, 34%, 59%, 97% { transform: scaleY(1); }
}
@keyframes happy-lid { 0%, 36%, 99% { opacity: 1; } 14%, 58% { opacity: 0; } }
@keyframes laugh {
  0%, 36%, 85%, 100% { transform: scaleY(0); }
  12%, 26%, 53%, 72% { transform: scaleY(1.15); }
  20%, 62% { transform: scaleY(.55); }
}
@media (prefers-reduced-motion: reduce) {
  .bati * { animation: none !important; }
  .lid { opacity: 0; }
  .blueberry .lid { opacity: 1; }
  .blueberry g.blink, .blueberry g.wink { opacity: 0; }
}
</style>
