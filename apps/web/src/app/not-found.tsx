import type { Metadata } from "next";
import Link from "next/link";
import styles from "./not-found.module.css";

export const metadata: Metadata = {
  title: "Page not found | WIBEZ",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.wrap}>
          <Link href="/" className={styles.brand}>
            WIBEZ
          </Link>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.wrap}>
          <p className={styles.kicker}>
            <b>404</b> / Not found
          </p>
          <h1 className={styles.title}>
            This page is <span className={styles.bar} aria-hidden="true" />
            <span className={styles.sr}>missing</span> or <em>never existed.</em>
          </h1>
          <p className={styles.copy}>Check the address, or go back to the start.</p>
          <Link className={styles.button} href="/">
            Back to the home page
          </Link>
        </div>
      </main>
      <footer className={styles.footer}>
        <div className={styles.wrap}>WIBEZ · Singapore</div>
      </footer>
    </div>
  );
}
