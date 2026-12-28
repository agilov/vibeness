import { Button } from '@vibeness/ui';
import { Hand } from 'lucide-react';
import { feature, useLive } from '@vibeness/sdk/window';
import { Panel } from '@vibeness/sdk/window';
import { Card } from '@vibeness/sdk/window';
import './greeting.css';

export default feature((v) => {
  function View() {
    const count = useLive(v.live<number>('count')) ?? 0;
    return (
      <Button className="greeting" onClick={() => void v.call('greet')}>
        <Hand size={14} /> Greeted {count} times
      </Button>
    );
  }
  v.add(Panel, { title: 'Greeting', icon: Hand, render: View }, { name: 'panel' });
  v.add(Card, { title: 'Greeting', render: View }, { name: 'card' });
});
