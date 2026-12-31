// Splits `rows` terminal rows between sections that want `wants` rows each: one row at a time in
// turn, so a short section gets all it wants and the longer ones split the rest evenly. Earlier
// sections come first when the rows don't divide evenly or run out.
export function shareRows(rows: number, wants: number[]): number[] {
  const shares = wants.map(() => 0);
  let left = Math.min(rows, wants.reduce((sum, want) => sum + want, 0));
  while (left > 0) {
    for (let i = 0; i < wants.length && left > 0; i++) {
      if (shares[i]! < wants[i]!) {
        shares[i]!++;
        left--;
      }
    }
  }
  return shares;
}
