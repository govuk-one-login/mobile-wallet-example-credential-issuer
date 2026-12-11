const DD_MM_YYYY = /^(\d{2})-(\d{2})-(\d{4})$/;

export function parseDdMmYyyy(value: string): Date | undefined {
  const match = DD_MM_YYYY.exec(value);
  if (match === null) {
    return undefined;
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  const isRealDate =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  return isRealDate ? date : undefined;
}
