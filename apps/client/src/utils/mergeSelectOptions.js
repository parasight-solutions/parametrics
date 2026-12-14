export function mergeSelectOptions(selected, options = []) {
  return [
    ...new Map(
      [selected, ...options]
        .filter(Boolean)
        .map((option) => [String(option.value), option]),
    ).values(),
  ];
}
