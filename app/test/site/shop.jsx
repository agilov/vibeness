import { useState } from 'react';
import { createRoot } from 'react-dom/client';

function Plan({ name, price }) {
  return (
    <article className="plan" style={{ width: 220, padding: 16, border: '1px solid #ddd', borderRadius: 10 }}>
      <h3>{name}</h3>
      <p>{price} a month</p>
    </article>
  );
}

function Shop() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState('');
  if (name === 'crash') throw new Error('The shop has crashed');
  return (
    <main style={{ padding: 32 }}>
      <h1>A shop</h1>
      <div style={{ display: 'flex', gap: 16 }}>
        <Plan name="Small" price="$4" />
        <Plan name="Large" price="$24" />
      </div>
      <p id="count">In the cart: {count}</p>
      <button type="button" onClick={() => setCount(count + 1)}>Add to cart</button>{' '}
      <button type="button" disabled>Pay</button>{' '}
      <input id="name" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
      <input id="secret" type="password" defaultValue="hunter2" />
      <p id="hello">{name && `Hello, ${name}`}</p>
      <a href="/">Home</a>
      <div style={{ height: 1500 }} />
      <footer id="end">The end</footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Shop />);
