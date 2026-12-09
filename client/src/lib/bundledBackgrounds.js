import backgroundFootball from '../../assets/backgrounds/football.jpg'
import backgroundStadium from '../../assets/backgrounds/stadium-match.jpg'
import backgroundNews from '../../assets/backgrounds/news-studio.jpg'
import backgroundFireworks from '../../assets/backgrounds/fireworks.jpg'
import backgroundStage from '../../assets/backgrounds/concert-stage.jpg'
import backgroundDaytime from '../../assets/backgrounds/daytime-city.jpg'
import backgroundNight from '../../assets/backgrounds/night-city.jpg'
import backgroundInterview from '../../assets/backgrounds/interview.jpg'
import backgroundSmpteBars from '../../assets/backgrounds/smpte-bars.svg'

import loopBroadcastMotion from '../../assets/backgrounds/loop-broadcast-motion.mp4'
import loopAnimation from '../../assets/backgrounds/loop-animation.mp4'
import loopNature from '../../assets/backgrounds/loop-nature.mp4'

export const BUNDLED_BACKGROUNDS = [
	{ src: backgroundNews, label: 'News Studio', category: 'News', mediaType: 'image' },
	{ src: backgroundStadium, label: 'Sports Stadium', category: 'Sports', mediaType: 'image' },
	{ src: backgroundFootball, label: 'Football Pitch', category: 'Sports', mediaType: 'image' },
	{ src: backgroundDaytime, label: 'Daytime City (Light)', category: 'Light', mediaType: 'image' },
	{ src: backgroundNight, label: 'Night Skyline (Dark)', category: 'Dark', mediaType: 'image' },
	{ src: backgroundStage, label: 'Concert Stage (Colorful)', category: 'Colorful', mediaType: 'image' },
	{ src: backgroundFireworks, label: 'Fireworks (Colorful)', category: 'Colorful', mediaType: 'image' },
	{ src: backgroundInterview, label: 'TV Interview', category: 'Interview', mediaType: 'image' },
	{ src: backgroundSmpteBars, label: 'SMPTE Color Bars', category: 'Test Pattern', mediaType: 'image' },

	{ src: loopBroadcastMotion, label: 'Broadcast Motion Loop', category: 'Video', mediaType: 'video' },
	{ src: loopAnimation, label: 'Animation Loop (Big Buck Bunny)', category: 'Video', mediaType: 'video' },
	{ src: loopNature, label: 'Nature Live Loop', category: 'Video', mediaType: 'video' },
]
