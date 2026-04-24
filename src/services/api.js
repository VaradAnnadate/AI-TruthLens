export async function queryDynamicModel(modelConfig, question, token) {
	try {
        let bodyPayload;
        
        if (modelConfig.payloadType === "completion") {
            bodyPayload = {
                model: modelConfig.id,
                prompt: question,
                max_tokens: 1000
            };
        } else {
            bodyPayload = {
                model: modelConfig.id,
                messages: [
                    {
                        role: "user",
                        content: question,
                    },
                ],
                max_tokens: 1000
            };
        }

		const response = await fetch(
			modelConfig.endpoint,
			{
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				method: "POST",
				body: JSON.stringify(bodyPayload),
			}
		);
		const result = await response.json();
		if (result.error) return `Error: ${result.error.message || JSON.stringify(result.error)}`;
		
        // Handle various return payload shapes
        if (modelConfig.payloadType === "completion") {
            return result.choices?.[0]?.text || JSON.stringify(result);
        }
		return result.choices?.[0]?.message?.content || JSON.stringify(result);
	} catch (error) {
		console.error(error);
		return `Error: ${error.message}`;
	}
}

export async function checkPromptQuality(question, token) {
	try {
		console.log("Checking prompt quality for:", question);
		const response = await fetch(
			"https://router.huggingface.co/v1/chat/completions",
			{
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				method: "POST",
				body: JSON.stringify({
					messages: [
						{
							role: "system",
							content: "You are a prompt quality evaluator. Analyze the user's prompt. If it is vague, lacks detail, or is too short, set isVague to true and provide a highly detailed, improved version of the prompt in improvedPrompt. If it is already detailed and specific, set isVague to false and improvedPrompt to null. ONLY output valid JSON strictly in the format: {\"isVague\": boolean, \"improvedPrompt\": string | null}.",
						},
						{
							role: "user",
							content: question,
						},
					],
					model: "openai/gpt-oss-120b:groq",
				}),
			}
		);
		const result = await response.json();
		if (result.error) {
			console.error("Prompt Quality Error:", result.error);
			return null;
		}
		
		const content = result.choices?.[0]?.message?.content;
		if (!content) return null;
		
		console.log("Prompt Quality Raw Content:", content);

		try {
			// Robustly extract the JSON object from the response string
			const jsonMatch = content.match(/\{[\s\S]*\}/);
			if (jsonMatch) {
				const parsed = JSON.parse(jsonMatch[0]);
				console.log("Parsed JSON:", parsed);
				return parsed;
			}
			return null;
		} catch (e) {
			console.error("Failed to parse JSON:", e);
			return null;
		}
	} catch (error) {
		console.error("Failed to fetch quality:", error);
		return null;
	}
}

export async function checkDateSensitivity(question, token) {
	try {
		const currentDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
		const response = await fetch(
			"https://router.huggingface.co/v1/chat/completions",
			{
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				method: "POST",
				body: JSON.stringify({
					messages: [
						{
							role: "system",
							content: `You are a temporal sensitivity classifier. Today's date is ${currentDate}. Analyze the user's prompt and decide if it requires knowledge of events or facts from the last 1-2 years (after ${new Date().getFullYear() - 2}). This includes recent news, current leaders, ongoing events, recent sports results, new product releases, current prices, live data, etc. If the question clearly requires very recent or real-time knowledge that an AI without an up-to-date training set would not reliably know, set isTooRecent to true. For general knowledge or historical questions, set isTooRecent to false. ONLY output valid JSON: {"isTooRecent": boolean}.`,
						},
						{
							role: "user",
							content: question,
						},
					],
					model: "openai/gpt-oss-120b:groq",
					max_tokens: 60,
				}),
			}
		);
		const result = await response.json();
		if (result.error) return null;
		const content = result.choices?.[0]?.message?.content;
		if (!content) return null;
		const jsonMatch = content.match(/\{[\s\S]*\}/);
		if (jsonMatch) return JSON.parse(jsonMatch[0]);
		return null;
	} catch (error) {
		console.error("Date sensitivity check failed:", error);
		return null;
	}
}

export async function categorizeQuestion(question, token) {
	// Try smarter models first - Qwen 9B is reliable for classification tasks
	const modelsToTry = [
		"Qwen/Qwen3.5-9B:together",
		"mistralai/Mistral-7B-Instruct-v0.2:featherless-ai",
		"openai/gpt-oss-120b:groq"
	];

	// Valid category words to validate against (prevent models from answering the question)
	const validCategories = new Set([
		"politics", "sports", "science", "gaming", "history", "technology",
		"geography", "literature", "health", "music", "art", "economics",
		"philosophy", "food", "education", "nature", "space", "law",
		"religion", "fashion", "programming", "mathematics", "culture",
		"medicine", "military", "business", "psychology", "cooking",
		"travel", "animals", "architecture", "cinema", "language",
		"physics", "chemistry", "biology", "astronomy", "cricket",
		"football", "soccer", "basketball", "tennis", "baseball",
		"entertainment", "media", "engineering", "environment", "finance",
		"marketing", "design", "security", "ethics", "sociology",
		"anthropology", "linguistics", "mythology", "agriculture",
		"transportation", "communication", "weather", "energy", "math",
		"general", "trivia", "anatomy", "nutrition", "fitness",
		"automotive", "aviation", "marine", "robotics", "ai",
	]);

	for (const model of modelsToTry) {
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				console.log(`Categorizing with ${model}, attempt ${attempt + 1}`);
				const response = await fetch(
					"https://router.huggingface.co/v1/chat/completions",
					{
						headers: {
							Authorization: `Bearer ${token}`,
							"Content-Type": "application/json",
						},
						method: "POST",
						body: JSON.stringify({
							messages: [
								{
									role: "user",
									content: `Task: Classify the topic of the following question into exactly ONE category word.\n\nQuestion: "${question}"\n\nChoose from: Politics, Sports, Science, Gaming, History, Technology, Geography, Literature, Health, Music, Art, Economics, Philosophy, Food, Education, Nature, Space, Law, Religion, Fashion, Programming, Mathematics, Culture, Medicine, Military, Business, Psychology, Cooking, Travel, Animals, Architecture, Cinema, Language, Physics, Chemistry, Biology, Astronomy, Entertainment, Engineering, Finance, Environment, Ethics, Trivia.\n\nDo NOT answer the question. Only reply with the single category word.\n\nCategory:`,
								},
							],
							model: model,
							max_tokens: 5,
							temperature: 0,
						}),
					}
				);
				const result = await response.json();

				if (result.error) {
					console.warn(`Categorization [${model}] attempt ${attempt + 1} failed:`, result.error?.message || result.error);
					await new Promise(resolve => setTimeout(resolve, 2000));
					continue;
				}

				const raw = result.choices?.[0]?.message?.content?.trim();
				console.log(`Categorization [${model}] raw response:`, raw);
				if (raw) {
					// Take only the first word, strip non-alpha chars
					const firstWord = raw.replace(/[^a-zA-Z\s]/g, '').trim().split(/\s+/)[0]?.toLowerCase();
					// Only accept if it looks like a real category (not a name or answer)
					if (firstWord && firstWord.length <= 20 && firstWord.length >= 2) {
						return firstWord.charAt(0).toUpperCase() + firstWord.slice(1);
					}
				}
				// Bad response, retry
				await new Promise(resolve => setTimeout(resolve, 1500));
			} catch (error) {
				console.error(`Categorization [${model}] attempt ${attempt + 1} error:`, error);
				await new Promise(resolve => setTimeout(resolve, 2000));
			}
		}
		console.warn(`All attempts for ${model} exhausted, trying next model...`);
	}
	return "General";
}
