const forwardingVendorKeys = new Set([
  'pacific', 'pacifc', 'pacificexpress', 'pxcpacificglobal',
  'pace', 'pacegroupinternational', 'atlantic', 'atlanticcourier', 'vayu', 'vayuexpress',
  'trustparcel', 'trustparcelusa', 'trustparceluk', 'malex', 'malexexpress'
])

export function hasVendorForwardingDetails(...codes) {
  return codes.some(code => forwardingVendorKeys.has(String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')))
}

export function mergeBookingForwarding(saved = [], live = [], legacy = [], ownAwbs = []) {
  const slots = new Map()
  const excluded = new Set(ownAwbs.map(awb => String(awb || '').trim().toUpperCase()))
  function add(slot, value) {
    const number = String(value || '').trim()
    const key = number.toUpperCase()
    if (![1, 2].includes(slot) || slots.has(slot) || !number || excluded.has(key) ||
        /^(?:0+|NULL|UNDEFINED|N[/.]?A\.?|NONE|[-.–—]+)$/i.test(number)) return
    slots.set(slot, number)
    excluded.add(key)
  }

  for (const { slot, number } of [...saved, ...live]) add(slot, number)
  if (slots.size === 0) {
    for (const number of legacy) add(slots.has(1) ? 2 : 1, number)
  }
  return [...slots].sort(([first], [second]) => first - second)
    .map(([slot, number]) => ({ slot, number }))
}

export function bookingDocumentActions(documents = []) {
  const invoice = documents.find(doc => doc.role === 'invoice')
  const awb = documents.find(doc => doc.role === 'awb')
  const label = documents.find(doc => doc.role === 'box') || documents.find(doc => doc.role === 'shipping-label')
  const sameStandardFile = (doc, standard) => standard &&
    (doc.id === standard.id || (doc.role === standard.role && doc.filename.toLowerCase() === standard.filename.toLowerCase()))
  const additional = documents.filter(doc => ![invoice, awb, label].some(standard => sameStandardFile(doc, standard)))
  return { invoice, awb, label, additional }
}
