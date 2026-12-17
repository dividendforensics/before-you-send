import Checker from "@/components/Checker";

export default function Home() {
  return (
    <main>
      <header className="hero">
        <p className="eyebrow">Before You Send</p>
        <h1>Check what the AI said before you pass it on.</h1>
        <p className="lede">
          AI answers sound sure even when a figure, a date or a quote is wrong. Paste the answer, check each fact
          against the original in a few minutes, and send it with receipts.
        </p>
      </header>
      <Checker />
      <footer className="foot">
        <p>
          The AI never gets the last word: a match only counts when its evidence appears word for word in the source
          you pasted, and you decide every verdict.
        </p>
      </footer>
    </main>
  );
}
