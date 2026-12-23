/** A delivery as a small ball: what happened, readable by eye and by screen reader. */
export default function BallChip({ ball }) {
  let label = String(ball.runsOffBat);
  let spoken = `${ball.runsOffBat} runs`;
  let kind = ball.runsOffBat === 4 ? 'four' : ball.runsOffBat === 6 ? 'six' : 'run';
  if (ball.wicket) [label, spoken, kind] = ['W', 'wicket', 'out'];
  else if (ball.extraType === 'wide') [label, spoken, kind] = ['Wd', 'wide', 'extra'];
  else if (ball.extraType === 'noball') [label, spoken, kind] = [`Nb${ball.runsOffBat || ''}`, 'no ball', 'extra'];

  return (
    <span className={`chip chip-${kind}`} role="img" aria-label={spoken}>
      {label}
    </span>
  );
}
