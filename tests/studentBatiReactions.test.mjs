import assert from 'node:assert/strict'
import { chooseBatiReaction } from '../src/utils/studentBatiReactions.js'

const score = { obtained: 2, maximum: 2 }
const nodes = [{ id: 'parent', title: 'Análisis' }, { id: 'leaf', title: 'Límites', parentId: 'parent' }]
const input = { score, nodes, beforeProgress: {}, afterProgress: {}, beforeHistory: [], afterHistory: [] }
assert.equal(chooseBatiReaction(input).type, 'perfect')
assert.equal(chooseBatiReaction({ ...input, score: { obtained: 0, maximum: 2 } }).type, 'encourage')
assert.equal(chooseBatiReaction({ ...input, score: { obtained: 1.5, maximum: 2 } }), null)
assert.equal(chooseBatiReaction({ ...input, score: { obtained: 0, maximum: 0 } }), null)
assert.equal(chooseBatiReaction({ ...input, afterProgress: { leaf: { percentage: 100 } } }).type, 'concept')
assert.equal(chooseBatiReaction({ ...input, beforeProgress: { leaf: { percentage: 100 } }, afterProgress: { leaf: { percentage: 100 } } }).type, 'perfect')
const streak = Array.from({ length: 3 }, () => ({ obtained: 1.75, maximum: 2 }))
assert.equal(chooseBatiReaction({ ...input, beforeHistory: streak.slice(1), afterHistory: streak }).type, 'streak')
assert.equal(chooseBatiReaction({ ...input, beforeHistory: streak, afterHistory: streak }).type, 'perfect')
console.log('Batis: celebración, progreso, rachas y ánimo correctos.')
