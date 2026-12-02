export function accountsForIdentity(accounts, integrationId) {
  if (!integrationId) return [];
  return accounts.filter(
    (account) =>
      account.integration_id === integrationId ||
      account.owners?.some((owner) => owner.integration_id === integrationId),
  );
}

export function selectionPayload(state, providerAccountName) {
  return {
    providerAccountName,
    integrationId: state.integrationId,
    ...(state.version == null ? {} : { expectedVersion: state.version }),
  };
}

export function isSelectionConflict(error) {
  const code = error?.errors?.[0]?.code || error?.code;
  return ["selection_version_conflict", "selection_version_required"].includes(
    code,
  );
}
