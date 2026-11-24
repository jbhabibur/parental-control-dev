import { useEffect, useState } from 'react';

interface UseSplashTimerOptions {
    delayMs?: number;
    onComplete: () => void;
}

export const useSplashTimer = ({
    delayMs = 1800,
    onComplete,
}: UseSplashTimerOptions) => {
    const [isFinished, setIsFinished] = useState(false);

    useEffect(() => {
        setIsFinished(false);

        const timer = setTimeout(() => {
            setIsFinished(true);
            onComplete();
        }, delayMs);

        return () => clearTimeout(timer);
    }, [delayMs, onComplete]);

    return { isFinished };
};