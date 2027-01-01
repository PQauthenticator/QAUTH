// Organization metadata lives inside the encrypted entry, never in a separate index.
export const categoryName = (value) =>
  typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').slice(0, 48) : ''
const folded = (value) => categoryName(value).toLocaleLowerCase('en')

export function organization(entry, categories = []) {
  const name = categoryName(entry?.category)
  const category = categories.find((c) => folded(c) === folded(name)) || name
  return {
    ...(entry?.favorite === true && { favorite: true }),
    ...(category && { category }),
  }
}

export function categoryList(entries) {
  const names = new Map()
  for (const entry of entries) {
    const name = categoryName(entry.category)
    if (name && !names.has(folded(name))) names.set(folded(name), name)
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'en'))
}

export function organizedEntries(entries, query = '', filter = 'all', category = '') {
  const term = query.trim().toLocaleLowerCase('en')
  return entries
    .filter((entry) => {
      const name = folded(entry.category)
      return (
        (filter !== 'favorites' || entry.favorite === true) &&
        (filter !== 'category' || name === folded(category)) &&
        (filter !== 'uncategorized' || !name) &&
        [entry.issuer, entry.label, categoryName(entry.category)]
          .join(' ')
          .toLocaleLowerCase('en')
          .includes(term)
      )
    })
    .sort((a, b) => Number(b.favorite === true) - Number(a.favorite === true))
}
