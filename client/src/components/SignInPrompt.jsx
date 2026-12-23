export default function SignInPrompt({ onSignIn, action }) {
  return (
    <p className="state">
      <button type="button" className="primary" onClick={onSignIn}>Log in to {action}</button>
    </p>
  );
}
