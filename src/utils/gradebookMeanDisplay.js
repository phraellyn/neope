const modes = new Set(['decimal', 'nearest', 'truncate', 'up'])

export function normalizeMeanDisplay(value = {}) {
  const mode = value?.mode === 'conditional' ? 'conditional' : modes.has(value?.mode) ? value.mode : 'decimal'
  const settings = { mode, showBoth: value?.showBoth === true }
  const minimumText = String(value?.minimum ?? '').trim().replace(',', '.')
  const minimum = minimumText ? Number(minimumText) : NaN
  if (Number.isFinite(minimum)) settings.minimum = Math.min(10, Math.max(0, minimum))
  if (mode !== 'conditional') return settings
  const thresholdText = String(value?.threshold ?? '').trim().replace(',', '.')
  const threshold = thresholdText ? Number(thresholdText) : NaN
  return {
    ...settings,
    threshold: Number.isFinite(threshold) ? Math.min(11, Math.max(0, threshold)) : 4,
    belowMode: modes.has(value?.belowMode) ? value.belowMode : 'truncate',
    aboveMode: modes.has(value?.aboveMode) ? value.aboveMode : 'nearest',
  }
}

export function formatGradebookMean(value, options = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return { primary: '', precise: '' }
  const number = Number(value)
  const settings = normalizeMeanDisplay(options)
  const { showBoth } = settings
  const mode = settings.mode === 'conditional'
    ? (number < settings.threshold ? settings.belowMode : settings.aboveMode)
    : settings.mode
  const precise = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number)
  if (mode === 'decimal') return { primary: precise, precise: '' }
  const rounded = mode === 'nearest' ? Math.round(number) : mode === 'truncate' ? Math.trunc(number) : Math.ceil(number)
  const displayed = settings.minimum === undefined ? rounded : Math.max(settings.minimum, rounded)
  return { primary: new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(displayed), precise: showBoth ? precise : '' }
}
