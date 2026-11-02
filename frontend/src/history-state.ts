/** The API already paged history; only current work has a compact client limit. */
export function visibleRunRows<T>(activity: T[], history: boolean) {
  return history ? activity : activity.slice(0, 4);
}
