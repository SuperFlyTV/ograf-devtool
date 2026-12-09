import * as React from 'react'
import { Button, ButtonGroup, Form, Badge, InputGroup, OverlayTrigger, Tooltip } from 'react-bootstrap'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
	faImage,
	faFilm,
	faVideo,
	faCamera,
	faRotateRight,
	faPlus,
	faXmark,
	faFolderOpen,
	faTv,
	faPen,
} from '@fortawesome/free-solid-svg-icons'
import { BUNDLED_BACKGROUNDS } from '../lib/bundledBackgrounds.js'
import { fileHandler } from '../FileHandler.js'
import {
	DEFAULT_DEBUG_SOURCE,
	DEFAULT_FAKE_CAMERA_ID,
	drawDebugTestPattern,
	fakeWebcamManager,
	nativeEnumerateDevices,
	nativeGetUserMedia,
} from '../renderer/FakeWebcamManager.js'

function isSourceActive(candidate, currentSource) {
	const src = currentSource || DEFAULT_DEBUG_SOURCE
	if (candidate.type === 'debug') return !src.type || src.type === 'debug'
	if (candidate.type === 'none') return src.type === 'none'
	if (candidate.type === 'color') return src.type === 'color' && src.value === candidate.value
	if (candidate.type === 'asset') return src.type === 'asset' && src.src === candidate.src
	if (candidate.type === 'local-file') return src.type === 'local-file' && src.key === candidate.key
	if (candidate.type === 'uploaded-file') return src.type === 'uploaded-file' && src.name === candidate.name
	if (candidate.type === 'webcam') return src.type === 'webcam' && src.deviceId === candidate.deviceId
	return false
}

function summarizeSource(source) {
	if (!source || !source.type || source.type === 'debug') return 'Debug Pattern'
	if (source.type === 'none') return 'Checkerboard'
	if (source.label) return source.label
	if (source.key) return source.key
	return source.type
}

function DebugPatternThumbnail({ cameraLabel }) {
	const canvasRef = React.useRef(null)

	React.useEffect(() => {
		let frame = 0
		const render = () => {
			const canvas = canvasRef.current
			if (!canvas) return
			const ctx = canvas.getContext('2d', { alpha: false })
			if (!ctx) return
			drawDebugTestPattern(ctx, canvas.width, canvas.height, {
				cameraLabel,
				frameRate: 30,
				frameIndex: frame++,
				nowMs: Date.now(),
			})
		}
		render()
		const timer = setInterval(render, 120)
		return () => clearInterval(timer)
	}, [cameraLabel])

	return (
		<canvas
			ref={canvasRef}
			width={320}
			height={180}
			style={{ width: '100%', height: '100%', display: 'block', objectFit: 'cover' }}
		/>
	)
}

export function FakeInputsPanel({ snapshot, onToggleEnabled }) {
	const { config, activeCounts = {}, requestedCameraIds = [] } = snapshot
	const cameras = config?.cameras || [{ deviceId: DEFAULT_FAKE_CAMERA_ID, label: 'Input 1' }]
	const sources = config?.sources || {}
	const enabled = Boolean(config?.enabled)

	const [selectedCameraId, setSelectedCameraId] = React.useState(() => cameras[0]?.deviceId || DEFAULT_FAKE_CAMERA_ID)
	const [selectedCategory, setSelectedCategory] = React.useState('all')

	// Keep selectedCameraId valid if cameras list changes
	React.useEffect(() => {
		if (!cameras.some((c) => c.deviceId === selectedCameraId)) {
			setSelectedCameraId(cameras[0]?.deviceId || DEFAULT_FAKE_CAMERA_ID)
		}
	}, [cameras, selectedCameraId])

	const selectedCameraIndex = Math.max(
		0,
		cameras.findIndex((c) => c.deviceId === selectedCameraId)
	)
	const selectedCamera = cameras[selectedCameraIndex] || cameras[0]
	const selectedCameraDisplayLabel =
		selectedCamera?.label?.trim() || `Input ${selectedCameraIndex + 1}`
	const currentSource = sources[selectedCamera.deviceId] || DEFAULT_DEBUG_SOURCE
	const labelInputRef = React.useRef(null)

	const setCurrentCameraSource = React.useCallback(
		(nextSource) => {
			fakeWebcamManager.setCameraSource(selectedCamera.deviceId, nextSource)
		},
		[selectedCamera.deviceId]
	)

	// Local folder media scanning
	const [localMediaList, setLocalMediaList] = React.useState([])
	const [reloadingLocal, setReloadingLocal] = React.useState(false)

	React.useEffect(() => {
		return () => {
			for (const item of localMediaList) {
				if (item.previewUrl) {
					try {
						URL.revokeObjectURL(item.previewUrl)
					} catch (_e) {}
				}
			}
		}
	}, [localMediaList])

	const reloadLocalMedia = React.useCallback(async () => {
		setReloadingLocal(true)
		try {
			await fileHandler.discoverFiles()
			const mediaFiles = []
			for (const [key, file] of Object.entries(fileHandler.files || {})) {
				const name = file.handle?.name?.toLowerCase() || ''
				const isVideo = name.endsWith('.mp4') || name.endsWith('.webm') || name.endsWith('.ogv')
				const isImage =
					name.endsWith('.png') ||
					name.endsWith('.jpg') ||
					name.endsWith('.jpeg') ||
					name.endsWith('.gif') ||
					name.endsWith('.svg') ||
					name.endsWith('.webp')
				if (!isImage && !isVideo) continue
				const fileContent = await file.handle.getFile()
				mediaFiles.push({
					key,
					fileContent,
					previewUrl: URL.createObjectURL(fileContent),
					mediaType: isVideo ? 'video' : 'image',
				})
			}
			mediaFiles.sort((a, b) => a.key.localeCompare(b.key))
			setLocalMediaList(mediaFiles)
		} catch (err) {
			console.error(err)
		} finally {
			setReloadingLocal(false)
		}
	}, [])

	// Resolve missing blob for restored local-file sources once localMediaList is scanned
	React.useEffect(() => {
		if (!localMediaList.length) return
		for (const cam of cameras) {
			const src = sources[cam.deviceId]
			if (src?.type === 'local-file' && !src.blob) {
				const match = localMediaList.find((m) => m.key === src.key)
				if (match) {
					fakeWebcamManager.setCameraSource(cam.deviceId, {
						...src,
						blob: match.fileContent,
						mediaType: match.mediaType,
					})
				}
			}
		}
	}, [localMediaList, cameras, sources])

	// Ad-hoc file upload picker (works even outside Local folder mode)
	const fileInputRef = React.useRef(null)
	const [uploadedPreviewUrl, setUploadedPreviewUrl] = React.useState(null)

	React.useEffect(() => {
		if (currentSource?.type === 'uploaded-file' && currentSource.blob) {
			const url = URL.createObjectURL(currentSource.blob)
			setUploadedPreviewUrl(url)
			return () => {
				try {
					URL.revokeObjectURL(url)
				} catch (_e) {}
			}
		} else {
			setUploadedPreviewUrl(null)
		}
	}, [currentSource])

	const handleFileInputChange = React.useCallback(
		(e) => {
			const file = e.target.files?.[0]
			if (!file) return
			const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|ogv)$/i.test(file.name)
			setCurrentCameraSource({
				type: 'uploaded-file',
				name: file.name,
				label: file.name,
				blob: file,
				mediaType: isVideo ? 'video' : 'image',
			})
			e.target.value = ''
		},
		[setCurrentCameraSource]
	)

	// Physical webcam passthrough picker (uses native bindings so it doesn't self-intercept)
	const [realWebcams, setRealWebcams] = React.useState(null)
	const [webcamError, setWebcamError] = React.useState(null)
	const [isLoadingWebcams, setIsLoadingWebcams] = React.useState(false)

	const openRealWebcamPicker = React.useCallback(async () => {
		setWebcamError(null)
		setIsLoadingWebcams(true)
		try {
			const stream = await nativeGetUserMedia({ video: true })
			stream.getTracks().forEach((track) => track.stop())
			const devices = await nativeEnumerateDevices()
			setRealWebcams(devices.filter((d) => d.kind === 'videoinput'))
		} catch (err) {
			console.error(err)
			setWebcamError(err?.message || 'Failed to access physical webcams')
		} finally {
			setIsLoadingWebcams(false)
		}
	}, [])

	const filteredBundled = React.useMemo(() => {
		if (selectedCategory === 'all') return BUNDLED_BACKGROUNDS
		if (selectedCategory === 'video') return BUNDLED_BACKGROUNDS.filter((b) => b.mediaType === 'video')
		if (selectedCategory === 'image') return BUNDLED_BACKGROUNDS.filter((b) => b.mediaType === 'image')
		return BUNDLED_BACKGROUNDS
	}, [selectedCategory])

	return (
		<div className="fake-inputs-panel p-3 rounded">
			{/* Top Enable Switch + Add Virtual Camera */}
			<div className="d-flex align-items-center justify-content-between gap-2 flex-wrap pb-2 mb-3 border-bottom border-secondary border-opacity-25">
				<div className="d-flex align-items-center gap-2">
					<Form.Check
						type="switch"
						id="fake-webcam-inputs-toggle"
						checked={enabled}
						onChange={(e) => {
							const next = e.target.checked
							if (onToggleEnabled) {
								onToggleEnabled(next)
							} else {
								fakeWebcamManager.setEnabled(next)
							}
						}}
						label={<span className="fw-semibold">Enable fake webcam inputs</span>}
						className="mb-0"
					/>
					<span className="text-muted small d-none d-md-inline">
						— replaces <code>getUserMedia</code> &amp; <code>enumerateDevices</code> with placeholder streams
					</span>
				</div>

				<Button
					size="sm"
					variant="outline-light"
					onClick={() => {
						const added = fakeWebcamManager.addVirtualCamera()
						if (added?.deviceId) setSelectedCameraId(added.deviceId)
					}}
					title="Expose an additional virtual videoinput device to enumerateDevices()"
				>
					<FontAwesomeIcon icon={faPlus} className="me-1" />
					Add virtual camera
				</Button>
			</div>

			{/* Virtual Camera Tabs */}
			<div className="fake-camera-tabs d-flex align-items-stretch gap-2 flex-wrap mb-3">
				{cameras.map((cam, idx) => {
					const isSelected = cam.deviceId === selectedCamera.deviceId
					const activeCount = activeCounts[cam.deviceId] || 0
					const wasRequested = requestedCameraIds.includes(cam.deviceId)
					const camSource = sources[cam.deviceId] || DEFAULT_DEBUG_SOURCE
					const displayLabel = cam.label?.trim() || `Input ${idx + 1}`

					return (
						<div
							key={cam.deviceId}
							role="button"
							tabIndex={0}
							className={`fake-camera-tab ${isSelected ? 'selected' : ''} ${!enabled ? 'is-disabled-mode' : ''}`}
							onClick={() => setSelectedCameraId(cam.deviceId)}
							onDoubleClick={() => {
								setSelectedCameraId(cam.deviceId)
								setTimeout(() => {
									labelInputRef.current?.focus()
									labelInputRef.current?.select()
								}, 0)
							}}
							onKeyDown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault()
									setSelectedCameraId(cam.deviceId)
								}
							}}
							title={`${displayLabel} (${cam.deviceId}) — Double-click to rename — Assigned: ${summarizeSource(camSource)}`}
						>
							<div className="d-flex align-items-center gap-2">
								<FontAwesomeIcon icon={faVideo} className="small text-muted" />
								<span className="fw-semibold small text-truncate">{displayLabel}</span>
								{activeCount > 0 ? (
									<Badge bg="success" className="fake-cam-status-badge">
										Active{activeCount > 1 ? ` ×${activeCount}` : ''}
									</Badge>
								) : wasRequested ? (
									<Badge bg="info" className="fake-cam-status-badge">
										Requested
									</Badge>
								) : (
									<Badge bg="secondary" className="fake-cam-status-badge text-muted">
										Idle
									</Badge>
								)}
								{cameras.length > 1 && (
									<button
										type="button"
										className="btn-remove-fake-cam"
										title={`Remove ${displayLabel}`}
										aria-label={`Remove ${displayLabel}`}
										onClick={(e) => {
											e.stopPropagation()
											fakeWebcamManager.removeVirtualCamera(cam.deviceId)
										}}
									>
										<FontAwesomeIcon icon={faXmark} />
									</button>
								)}
							</div>
							<div className="fake-cam-source-summary text-muted text-truncate">
								{summarizeSource(camSource)}
							</div>
						</div>
					)
				})}
			</div>

			{/* Shared Media Source Picker for Selected Camera */}
			<div className={!enabled ? 'opacity-75' : ''}>
				<div className="d-flex align-items-center justify-content-between gap-2 mb-2 flex-wrap">
					<div className="d-flex align-items-center gap-2 flex-wrap">
						<InputGroup size="sm" style={{ width: 'auto', minWidth: '250px' }}>
							<InputGroup.Text title="Device label exposed via enumerateDevices() and MediaStreamTrack.label">
								<FontAwesomeIcon icon={faPen} className="me-1 small" />
								Camera label
							</InputGroup.Text>
							<Form.Control
								ref={labelInputRef}
								type="text"
								value={selectedCamera.label ?? ''}
								placeholder={`Input ${selectedCameraIndex + 1}`}
								aria-label="Fake camera label"
								onChange={(e) => {
									fakeWebcamManager.renameVirtualCamera(selectedCamera.deviceId, e.target.value, {
										emitDeviceChange: false,
									})
								}}
								onBlur={(e) => {
									const trimmed = e.target.value.trim() || `Input ${selectedCameraIndex + 1}`
									fakeWebcamManager.renameVirtualCamera(selectedCamera.deviceId, trimmed, {
										emitDeviceChange: true,
									})
								}}
								onKeyDown={(e) => {
									if (e.key === 'Enter') {
										e.preventDefault()
										e.currentTarget.blur()
									}
								}}
							/>
						</InputGroup>
					</div>
					<ButtonGroup size="sm">
						<Button
							variant={selectedCategory === 'all' ? 'primary' : 'outline-secondary'}
							onClick={() => setSelectedCategory('all')}
						>
							All ({BUNDLED_BACKGROUNDS.length + 4})
						</Button>
						<Button
							variant={selectedCategory === 'video' ? 'primary' : 'outline-secondary'}
							onClick={() => setSelectedCategory('video')}
						>
							<FontAwesomeIcon icon={faFilm} className="me-1" />
							Video Loops ({BUNDLED_BACKGROUNDS.filter((b) => b.mediaType === 'video').length + 1})
						</Button>
						<Button
							variant={selectedCategory === 'image' ? 'primary' : 'outline-secondary'}
							onClick={() => setSelectedCategory('image')}
						>
							<FontAwesomeIcon icon={faImage} className="me-1" />
							Images ({BUNDLED_BACKGROUNDS.filter((b) => b.mediaType === 'image').length + 3})
						</Button>
					</ButtonGroup>
				</div>

				<div className="image-list mb-3">
					{/* Live Animated Debug Test Pattern (shown in All & Video Loops) */}
					{(selectedCategory === 'all' || selectedCategory === 'video') && (
						<div
							className={`thumbnail ${isSourceActive({ type: 'debug' }, currentSource) ? 'active' : ''}`}
							title="Animated SMPTE bars with live moving sync indicator, timecode, input name, and resolution"
							onClick={() => setCurrentCameraSource({ ...DEFAULT_DEBUG_SOURCE })}
						>
							<div className="thumbnail-preview">
								<DebugPatternThumbnail cameraLabel={selectedCameraDisplayLabel} />
								<span
									className="badge bg-primary position-absolute"
									style={{ bottom: 3, right: 3, fontSize: '0.62rem', padding: '0.2em 0.4em' }}
								>
									<FontAwesomeIcon icon={faTv} className="me-1" />
									Debug
								</span>
							</div>
							<div className="thumbnail-label">Debug Test Pattern</div>
						</div>
					)}

					{/* Solid & Checkerboard Patterns */}
					{(selectedCategory === 'all' || selectedCategory === 'image') && (
						<>
							<div
								className={`thumbnail ${isSourceActive({ type: 'none' }, currentSource) ? 'active' : ''}`}
								title="Checkerboard pattern"
								onClick={() => setCurrentCameraSource({ type: 'none', label: 'Checkerboard' })}
							>
								<div className="thumbnail-preview checkered-bg"></div>
								<div className="thumbnail-label">Checkerboard</div>
							</div>
							<div
								className={`thumbnail ${isSourceActive({ type: 'color', value: 'white' }, currentSource) ? 'active' : ''}`}
								title="Solid White frame"
								onClick={() => setCurrentCameraSource({ type: 'color', value: 'white', label: 'Solid White' })}
							>
								<div className="thumbnail-preview" style={{ backgroundColor: 'white' }}></div>
								<div className="thumbnail-label">Solid White</div>
							</div>
							<div
								className={`thumbnail ${isSourceActive({ type: 'color', value: 'black' }, currentSource) ? 'active' : ''}`}
								title="Solid Black frame"
								onClick={() => setCurrentCameraSource({ type: 'color', value: 'black', label: 'Solid Black' })}
							>
								<div className="thumbnail-preview" style={{ backgroundColor: 'black' }}></div>
								<div className="thumbnail-label">Solid Black</div>
							</div>
						</>
					)}

					{/* Bundled Images & Video Loops */}
					{filteredBundled.map((bg) => {
						const isActive = isSourceActive({ type: 'asset', src: bg.src }, currentSource)
						return (
							<div
								className={`thumbnail ${isActive ? 'active' : ''}`}
								key={bg.label}
								title={`${bg.label} (${bg.mediaType === 'video' ? 'Video Loop' : bg.category})`}
								onClick={() =>
									setCurrentCameraSource({
										type: 'asset',
										src: bg.src,
										label: bg.label,
										mediaType: bg.mediaType,
									})
								}
							>
								<div className="thumbnail-preview">
									{bg.mediaType === 'video' ? (
										<>
											<video src={bg.src} autoPlay loop muted playsInline />
											<span
												className="badge bg-danger position-absolute"
												style={{ bottom: 3, right: 3, fontSize: '0.62rem', padding: '0.2em 0.4em' }}
											>
												<FontAwesomeIcon icon={faFilm} className="me-1" />
												Loop
											</span>
										</>
									) : (
										<img src={bg.src} alt={bg.label} />
									)}
								</div>
								<div className="thumbnail-label">{bg.label}</div>
							</div>
						)
					})}

					{/* Scanned Local Folder Media */}
					{localMediaList.map((media) => {
						const isActive = isSourceActive({ type: 'local-file', key: media.key }, currentSource)
						return (
							<div
								className={`thumbnail ${isActive ? 'active' : ''}`}
								key={media.key}
								title={`Local file: ${media.key}`}
								onClick={() =>
									setCurrentCameraSource({
										type: 'local-file',
										key: media.key,
										label: media.key,
										blob: media.fileContent,
										mediaType: media.mediaType,
									})
								}
							>
								<div className="thumbnail-preview">
									{media.mediaType === 'video' ? (
										<>
											<video src={media.previewUrl} autoPlay loop muted playsInline />
											<span
												className="badge bg-secondary position-absolute"
												style={{ bottom: 3, right: 3, fontSize: '0.62rem', padding: '0.2em 0.4em' }}
											>
												<FontAwesomeIcon icon={faVideo} className="me-1" />
												Video
											</span>
										</>
									) : (
										<img src={media.previewUrl} alt={media.key} />
									)}
								</div>
								<div className="thumbnail-label">{media.key}</div>
							</div>
						)
					})}

					{/* Active Uploaded File Card */}
					{currentSource?.type === 'uploaded-file' && uploadedPreviewUrl && (
						<div className="thumbnail active" title={`Chosen file: ${currentSource.label}`}>
							<div className="thumbnail-preview">
								{currentSource.mediaType === 'video' ? (
									<video src={uploadedPreviewUrl} autoPlay loop muted playsInline />
								) : (
									<img src={uploadedPreviewUrl} alt={currentSource.label} />
								)}
							</div>
							<div className="thumbnail-label">{currentSource.label}</div>
						</div>
					)}
				</div>

				{/* Action Toolbar: Local folder scan, Ad-hoc file picker, Real Webcam passthrough */}
				<div className="d-flex align-items-center gap-2 flex-wrap">
					{fileHandler.dirHandle ? (
						reloadingLocal ? (
							<Button size="sm" variant="outline-light" disabled>
								<FontAwesomeIcon icon={faRotateRight} spin className="me-1" />
								Scanning...
							</Button>
						) : (
							<Button size="sm" variant="outline-light" onClick={reloadLocalMedia}>
								<FontAwesomeIcon icon={faImage} className="me-1" />
								Scan local media
							</Button>
						)
					) : (
						<OverlayTrigger overlay={<Tooltip>Only available in Local folder mode.</Tooltip>}>
							<span className="d-inline-block">
								<Button size="sm" variant="outline-light" disabled style={{ pointerEvents: 'none' }}>
									<FontAwesomeIcon icon={faImage} className="me-1" />
									Scan local media
								</Button>
							</span>
						</OverlayTrigger>
					)}

					<input
						ref={fileInputRef}
						type="file"
						accept="image/*,video/*"
						className="d-none"
						onChange={handleFileInputChange}
					/>
					<Button size="sm" variant="outline-light" onClick={() => fileInputRef.current?.click()}>
						<FontAwesomeIcon icon={faFolderOpen} className="me-1" />
						Choose file…
					</Button>

					{isLoadingWebcams ? (
						<Button size="sm" variant="outline-light" disabled>
							<FontAwesomeIcon icon={faCamera} className="me-1" />
							Connecting...
						</Button>
					) : (
						<Button size="sm" variant="outline-light" onClick={openRealWebcamPicker}>
							<FontAwesomeIcon icon={faCamera} className="me-1" />
							Real webcam passthrough
						</Button>
					)}
				</div>

				{webcamError && (
					<div className="alert alert-danger mt-2 mb-0 py-1 px-2 small" role="alert">
						{webcamError}
					</div>
				)}

				{realWebcams && (
					<div className="image-list mt-2">
						{realWebcams.length === 0 ? (
							<div className="small text-muted">No physical webcams found.</div>
						) : (
							realWebcams.map((webcam, i) => {
								const isActive = isSourceActive({ type: 'webcam', deviceId: webcam.deviceId }, currentSource)
								const label = webcam.label || `Physical Webcam ${i + 1}`
								return (
									<div
										className={`thumbnail ${isActive ? 'active' : ''}`}
										key={webcam.deviceId || i}
										title={`Passthrough: ${label}`}
										onClick={() => {
											setCurrentCameraSource({
												type: 'webcam',
												deviceId: webcam.deviceId,
												label: `Real: ${label}`,
											})
											setRealWebcams(null)
										}}
									>
										<div
											className="thumbnail-preview d-flex align-items-center justify-content-center text-center p-2"
											style={{ background: '#222', color: 'white', fontSize: '0.78rem' }}
										>
											<FontAwesomeIcon icon={faCamera} className="me-1" />
											{label}
										</div>
										<div className="thumbnail-label">{label}</div>
									</div>
								)
							})
						)}
					</div>
				)}
			</div>
		</div>
	)
}
