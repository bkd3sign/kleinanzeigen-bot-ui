'use client';

import { Component, type ReactNode } from 'react';
import { FieldHint, Panel } from '@/components/ui';

interface WidgetErrorBoundaryProps {
  title: string;
  /** A change of this value gives a failed widget another try (a different size can render fine) */
  resetKey?: string;
  children: ReactNode;
}

/** Keeps one failing widget from taking the whole board down: it shows a card with its title instead. */
export class WidgetErrorBoundary extends Component<WidgetErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidUpdate(prev: WidgetErrorBoundaryProps): void {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  componentDidCatch(error: unknown): void {
    console.error(`Dashboard widget "${this.props.title}" failed to render`, error);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Panel title={this.props.title} desc="Beim Darstellen ist ein Fehler aufgetreten.">
        <FieldHint>{this.props.title} konnte nicht angezeigt werden.</FieldHint>
      </Panel>
    );
  }
}
