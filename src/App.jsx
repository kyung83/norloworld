import CoachingPage from "./components/CoachingPage";

export default function App() {
  return <>
    <header className="app-header">
      <div className="brand">
        <span className="brand-logo"><img src={import.meta.env.BASE_URL + "northern-logistics-logo.png"} alt="Northern Logistics" width="120" height="55" /></span>
        <h1>Coaching Submission Form</h1>
      </div>
      <a className="site-switch" href="../norloworld-dashboard/">
        <span aria-hidden="true">📊</span> Dashboard
      </a>
    </header>
    <main className="coaching-form"><CoachingPage /></main>
  </>;
}
