// Frame for the public pages (home, privacy policy): logo header and footer links.
import type { ReactNode } from "react";
import { Link } from "react-router";
import styles from "../styles/public.module.css";

export { styles as publicStyles };

export function PublicPage({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <Link to="/"><img src="/icon-192.png" alt="" /></Link>
        <Link to="/">Sendev</Link>
      </header>
      <main className={styles.main}>{children}</main>
      <footer className={styles.foot}>
        <span>© {new Date().getFullYear()} Sendev</span>
        <Link to="/privacy">Privacy policy</Link>
        <a href="https://sendev.org">sendev.org</a>
      </footer>
    </div>
  );
}
