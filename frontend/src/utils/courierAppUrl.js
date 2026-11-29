const previewOrigin = 'https://purple-raccoon-753399.hostingersite.com'
const localHostnames = new Set(['localhost', '127.0.0.1', '[::1]'])

export function courierAppUrl(path) {
  const { hostname, origin } = window.location
  const appOrigin = localHostnames.has(hostname) ? previewOrigin : origin
  let url
  try {
    url = new URL(path, appOrigin)
  } catch {
    return ''
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''

  if (url.origin === previewOrigin && url.pathname.startsWith('/uploads/')) {
    return new URL(url.pathname + url.search + url.hash, appOrigin).href
  }

  return url.href
}
