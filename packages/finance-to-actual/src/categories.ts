import type { FinCategory } from '@boundarylabs/finance-tables';
import type { ActualCategoryGroup, ActualPort } from './port.ts';

/** The Actual group for finance categories that have none. */
export const UNGROUPED = 'Imported';

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/**
 * Finds or creates an Actual category for each finance category, keyed `<source>|<source_id>`.
 * An existing category with the same name, in any case, is reused: first in a group of the same
 * kind (income or expense), then in any group. Income categories are created in Actual's income
 * group; others in the group with their group's name, created when missing.
 */
export async function ensureCategories(port: ActualPort, categories: FinCategory[]): Promise<Map<string, string>> {
  const groups: ActualCategoryGroup[] = await port.categoryGroups();
  const ids = new Map<string, string>();
  for (const c of categories) {
    const find = (gs: ActualCategoryGroup[]) => gs.flatMap((g) => g.categories).find((x) => same(x.name, c.name));
    const found = find(groups.filter((g) => g.isIncome === c.isIncome)) ?? find(groups);
    if (found) {
      ids.set(`${c.source}|${c.sourceId}`, found.id);
      continue;
    }
    let group: ActualCategoryGroup | undefined;
    if (c.isIncome) {
      group = groups.find((g) => g.isIncome);
      if (!group) throw new Error('The Actual budget has no income category group');
    } else {
      // Actual refuses a second group of the same name in any case, so a name the income group
      // already has gets a suffix.
      let name = c.groupName ?? UNGROUPED;
      if (groups.some((g) => g.isIncome && same(g.name, name))) name = `${name} (expenses)`;
      group = groups.find((g) => !g.isIncome && same(g.name, name));
      if (!group) {
        group = { id: await port.createCategoryGroup(name), name, isIncome: false, categories: [] };
        groups.push(group);
      }
    }
    const id = await port.createCategory(c.name, group.id, c.isIncome);
    group.categories.push({ id, name: c.name });
    ids.set(`${c.source}|${c.sourceId}`, id);
  }
  return ids;
}
