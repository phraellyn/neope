<script setup>
import { onMounted, ref } from 'vue'
import StudentBati from './StudentBati.vue'
import MathText from './MathText.vue'

const props = defineProps({ reaction: { type: Object, required: true } })
const emit = defineEmits(['close'])
const stage = ref(null)
const squad = ['blueberry', 'apple', 'lemon', 'strawberry']
const soloists = {
  perfect: ['blueberry', 'apple'],
  streak: ['lemon', 'blueberry'],
  encourage: ['strawberry', 'apple'],
}
const solo = soloists[props.reaction.type]?.[props.reaction.alternate ? 1 : 0]
onMounted(() => stage.value?.showModal())
</script>

<template>
  <dialog v-if="reaction.type === 'concept'" ref="stage" class="stage"
    :aria-label="reaction.title + ' ' + reaction.detail" @cancel.prevent="emit('close')" @click="emit('close')">
    <button class="dismiss" type="button" aria-label="Cerrar celebración" autofocus>×</button>
    <div class="confetti" aria-hidden="true">
      <i v-for="n in 48" :key="n" :style="{
        left: (n * 37 % 100) + '%', '--drift': (n * 43 % 26 - 13) + 'vw',
        animationDelay: (n * 17 % 31) / 10 + 's', animationDuration: (2.1 + (n % 6) * .25) + 's',
      }" />
    </div>
    <div class="show">
      <svg class="medal" viewBox="0 0 100 80" fill="none" aria-hidden="true">
        <path d="M50 4 61 24 85 28 68 46 72 70 50 59 28 70 32 46 15 28 39 24Z"
          fill="#ffcb4b" stroke="#fff1a8" stroke-linejoin="round" stroke-width="5" />
        <path d="m39 38 8 8 15-17" stroke="#9e5708" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M4 10Q12 10 12 0Q12 10 21 10Q12 11 12 21Q12 11 4 10M77 57Q88 57 88 43Q88 57 100 57Q88 58 88 72Q88 58 77 57" fill="#fff" />
      </svg>
      <strong><MathText :text="reaction.title" /></strong>
      <MathText class="detail" :text="reaction.detail" />
      <div class="dancers" aria-hidden="true">
        <div v-for="(fruit, i) in squad" :key="fruit" class="spot"
          :style="{ '--beat': i * .16 + 's', '--gesture-delay': (.45 + i * .16) + 's' }">
          <div class="dancer"><StudentBati :fruit="fruit" /></div>
        </div>
      </div>
    </div>
  </dialog>

  <div v-else class="reaction" :class="[reaction.type, { alternate: reaction.alternate }]" role="status">
    <div class="message">
      <button type="button" class="close" aria-label="Cerrar mensaje" @click="emit('close')">×</button>
      <strong><MathText :text="reaction.title" /></strong>
      <MathText class="detail" :text="reaction.detail" />
    </div>
    <div class="character" aria-hidden="true">
      <StudentBati :fruit="solo" />
      <span class="sparkle">{{ reaction.type === 'encourage' ? '♥' : '✦' }}</span>
      <span class="sparkle small">✧</span>
    </div>
  </div>
</template>

<style scoped>
.reaction {
  position: fixed; z-index: 2100; right: max(8px, env(safe-area-inset-right)); bottom: max(8px, env(safe-area-inset-bottom));
  display: flex; align-items: flex-end; width: min(390px, calc(100vw - 16px)); pointer-events: none;
  animation: enter .55s cubic-bezier(.16,.85,.25,1.15) both, leave .35s 5.15s forwards;
}
.message {
  position: relative; flex: 1; min-width: 0; margin: 0 -7px 35px 0; padding: 11px 33px 11px 14px;
  border: 1px solid #dce5f1; border-radius: 7px; background: #fff; box-shadow: 0 5px 22px #19344b24; color: #355a84;
}
.message strong,.message .detail { display: block; overflow-wrap: anywhere; }
.message strong { font-size: .88rem; }
.message .detail { margin-top: 2px; font-size: .76rem; line-height: 1.3; }
.close, .dismiss { position: absolute; right: 0; top: 0; width: 36px; height: 36px; font-size: 21px; line-height: 1; color: #748aa0; pointer-events: auto; }
.character { position: relative; flex: 0 0 148px; transform-origin: 50% 90%; animation: sway 1.8s .5s ease-in-out 2; }
.streak .character { animation: bounce .7s .55s ease-in-out 3; }
.perfect .character { animation: hop 1.1s .52s ease-in-out 2; }
.alternate .character { animation-direction: reverse; --gesture-delay: .85s; }
.sparkle { position: absolute; color: #edae38; font-size: 22px; left: 3px; top: 12px; animation: twinkle .8s alternate infinite; }
.encourage .sparkle { color: #fa748b; }
.small { left: auto; right: 2px; top: 5px; animation-delay: .35s; }
@keyframes enter { from { transform: translateX(115%) rotate(9deg); } to { transform: none; } }
@keyframes leave { to { transform: translateY(105%); opacity: 0; } }
@keyframes sway { 25% { transform: rotate(-6deg) translateY(-4px); } 70% { transform: rotate(5deg); } }
@keyframes twinkle { from { opacity: .35; transform: scale(.7); } to { opacity: 1; transform: scale(1.1); } }
@keyframes bounce { 20% { transform: scale(1.05,.94); } 55% { transform: translateY(-12%) rotate(-7deg); } }
@keyframes hop { 15% { transform: rotate(-8deg); } 45% { transform: translateY(-22%) rotate(9deg); } 77% { transform: scale(1.05,.94); } }

.stage {
  position: fixed; inset: 0; margin: 0; width: 100%; height: 100%; max-width: none; max-height: none;
  padding: 0; border: 0; overflow: hidden; color: white; text-align: center;
  background: radial-gradient(ellipse at 50% 54%, #406baf, #1d285e 55%, #101839);
}
.stage[open] {
  display: grid; place-items: center;
  animation: fade .24s both, fade .36s 5.14s reverse forwards;
}
.stage::backdrop { background: transparent; }
.dismiss { width: 46px; height: 46px; top: env(safe-area-inset-top); right: env(safe-area-inset-right); color: white; font-size: 30px; z-index: 1; }
.show { position: relative; width: min(94vw, 138dvh, 790px); display: grid; justify-items: center; }
.medal { width: min(22vw, 15dvh, 110px); animation: medal .62s cubic-bezier(.18,.95,.4,1.32) both; }
.show strong { line-height: 1.14; font-size: clamp(1.24rem, min(6.7vw, 8dvh), 2.8rem); letter-spacing: -.025em; text-shadow: 0 3px 8px #12235570; }
.show > .detail {
  margin-top: 6px; padding: .3em .15em; line-height: 1.5;
  font-size: clamp(.95rem, min(4.5vw, 5dvh), 1.45rem); color: #ffeaab;
  overflow-wrap: anywhere; max-width: 94%; max-height: 25dvh;
  overflow: auto; scrollbar-width: none;
}
.show > .detail::-webkit-scrollbar { display: none; }
.show > .detail :deep(.katex-display) { scrollbar-width: none; }
.show > .detail :deep(.katex-display::-webkit-scrollbar) { display: none; }
.dancers { width: 100%; display: flex; margin-top: min(11vw, 11dvh, 80px); }
.spot { width: 25%; position: relative; }
.spot::before {
  content: ''; position: absolute; inset: 90% 6% -7%; border-radius: 50%;
  background: radial-gradient(ellipse, #102052a8, transparent 70%);
  animation: fade .45s var(--beat) both;
}
.dancer {
  transform-origin: center bottom;
  animation: arrive .48s var(--beat) backwards,
    dance 1.28s calc(.96s + var(--beat)) ease-in-out 2,
    jump .88s 4s ease-in-out;
}
.spot:nth-child(even) .dancer { --lean: -9deg; }
.confetti { position: absolute; inset: 0; pointer-events: none; }
.confetti i { position: absolute; width: 7px; height: 13px; top: -18px; background: #ffd35c; animation: fall linear both; }
.confetti i:nth-child(4n) { background: #92e8ff; }
.confetti i:nth-child(4n+1) { background: #ff9aaf; border-radius: 50%; height: 7px; }
.confetti i:nth-child(4n+2) { background: #b6ef86; }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes medal { from { transform: scale(0) rotate(-35deg); } }
@keyframes arrive { from { opacity: 0; transform: translateY(50%) scale(.6); } 70% { transform: translateY(-12%); } }
@keyframes dance {
  12.5% { transform: translateY(-27%) rotate(var(--lean, 9deg)); }
  25%, 75% { transform: scale(1.05,.94); }
  50% { transform: translateX(4%) rotate(-8deg); }
  87% { transform: translateX(-3%) rotate(7deg); }
}
@keyframes jump {
  14%, 83% { transform: scale(1.08,.88); }
  45% { transform: translateY(-37%) rotate(var(--lean, 9deg)); }
}
@keyframes fall { to { transform: translate(var(--drift), 110dvh) rotate(540deg) rotateY(360deg); opacity: .25; } }
@media (max-width: 600px) {
  .character { flex-basis: 114px; }
  .message { margin-bottom: 26px; }
  .reaction { width: min(330px, calc(100vw - 16px)); }
}
@media (max-width: 600px) and (orientation: portrait) {
  .dancers {
    width: min(81vw, 48dvh); flex-wrap: wrap;
    margin-top: min(17vw, 10dvh); row-gap: min(13vw, 8dvh);
  }
  .spot { width: 50%; }
  .show > .detail { max-height: 18dvh; }
}
@media (prefers-reduced-motion: reduce) {
  .reaction, .character, .sparkle, .stage[open], .dancer, .spot::before, .medal { animation: none; }
  .confetti { display: none; }
}
</style>
