import { Link } from "react-router-dom";
import tumbleweed from "../assets/tumbleweed.svg";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center py-16 text-center">
      <img src={tumbleweed} alt="" width={180} height={165} className="cc-tumble cc-art" />
      <h1 className="cc-title mt-6">This trail goes nowhere</h1>
      <p className="cc-lede">There's no page at this address. The launches are back in town.</p>
      <Link to="/" className="cc-btn cc-btn-primary">Back to launches</Link>
    </div>
  );
}
