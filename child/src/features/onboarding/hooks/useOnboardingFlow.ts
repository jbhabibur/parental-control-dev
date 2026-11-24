import { useEffect, useState } from 'react';

export function useBindingCodeInput(initialCode = '') {
  const [code, setCode] = useState(initialCode.slice(0, 6));

  const handleChangeCode = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '').slice(0, 6);
    setCode(cleaned);
  };

  const getDigitAt = (index: number) => code[index] || '';

  const isComplete = code.length === 6;

  return {
    code,
    setCode,
    handleChangeCode,
    getDigitAt,
    isComplete,
  };
}

export function useCountdownSeconds(active: boolean, initialSeconds = 3) {
  const [secondsLeft, setSecondsLeft] = useState(initialSeconds);

  useEffect(() => {
    if (!active) {
      setSecondsLeft(initialSeconds);
      return;
    }

    setSecondsLeft(initialSeconds);
    const timer = setInterval(() => {
      setSecondsLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [active, initialSeconds]);

  return {
    secondsLeft,
    isReady: secondsLeft === 0,
  };
}
