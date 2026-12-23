import { useState } from 'react';
import { storage } from '../api.js';

const supported = 'Notification' in window && 'serviceWorker' in navigator;
const enabled = () => supported && Notification.permission === 'granted' && storage.get('wicketAlerts') === true;

/** Shown when the app is open but in a background tab. */
export async function notifyWicket(ball) {
  if (!enabled() || !document.hidden) return;
  const registration = await navigator.serviceWorker.getRegistration();
  registration?.showNotification('Wicket!', {
    body: `${ball.wicket.playerOut} is ${ball.wicket.type}. ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}`,
    icon: '/icon.svg',
    tag: 'wicket',
  });
}

export default function WicketAlerts() {
  const [on, setOn] = useState(enabled);
  if (!supported) return null;

  async function toggle() {
    const next = !on && (await Notification.requestPermission()) === 'granted';
    storage.set('wicketAlerts', next);
    setOn(next);
  }

  return (
    <button type="button" className="ghost" aria-pressed={on} onClick={toggle}>
      {on ? 'Alerts on' : 'Wicket alerts'}
    </button>
  );
}
