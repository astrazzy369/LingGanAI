// Keep the project name within the editor and API's 60 UTF-16 unit limit.
function fit(value, length) {
  return value.slice(0, length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
}

export function nextProjectName(label, projects) {
  const base = label.trim() || '商品套装'
  const used = new Set(projects.map(project => project.name.trim()))
  let candidate = fit(base, 60)
  for (let n = 2; used.has(candidate); n++) {
    const suffix = ' (' + n + ')'
    candidate = fit(base, 60 - suffix.length) + suffix
  }
  return candidate
}

export function repeatedNames(projects) {
  const seen = new Set(), repeated = new Set()
  for (const {name} of projects) {
    const value = name.trim()
    if (seen.has(value)) repeated.add(value)
    seen.add(value)
  }
  return repeated
}
