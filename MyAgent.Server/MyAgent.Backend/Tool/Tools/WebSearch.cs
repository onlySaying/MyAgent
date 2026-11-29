using System.ComponentModel;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Tool.Attributes;

namespace MyAgent.Backend.Tool.Tools;

[AgentTool("web_search", """
						 Allows the assistant to search the web and use the results to inform responses.
						 - Provides up-to-date information for current events and recent data.
						 - Returns search results as a JSON array of titles, URLs, and page ages.
						 - Use this tool for accessing information beyond your knowledge cutoff.
						 - Searches are performed automatically within a single API call.

						 CRITICAL REQUIREMENT - You MUST follow this:
						   - After answering the user's question, you MUST include a "Sources:" section
						     at the end of your response.
						   - In the Sources section, list all relevant URLs from the search results as
						     markdown hyperlinks: [Title](URL)
						   - This is MANDATORY - never skip including sources in your response.

						 Usage notes:
						   - Domain filtering is supported to include or block specific websites.

						 IMPORTANT - Use the correct year in search queries:
						   - You MUST use the current year when searching for recent information,
						     documentation, or current events.
						   - Example: If the user asks for "latest React docs", search for
						     "React documentation" with the current year, NOT last year.
						 """)]
	// Web Search Tool입니다. 키워드 기반으로 여러 검색 결과(제목, URL, 페이지 날짜)를 반환합니다.
	// 특정 페이지의 본문을 읽지는 않습니다.
public class WebSearch(ProviderRegistry Providers) : AgentTool<WebSearch.Input>
{
	public sealed record Input(
		// web_search Tool의 입력 파라미터입니다.
		[property: JsonPropertyName("query")]
		[property: Description("The search query to use")]
		string Query,

		[property: JsonPropertyName("allowed_domains")]
		[property: Description("Only include search results from these domains")]
		string[]? AllowedDomains = null,

		[property: JsonPropertyName("blocked_domains")]
		[property: Description("Never include search results from these domains")]
		string[]? BlockedDomains = null);

	private const int MaxUses = 30;
		// 보조 호출 한 번의 최대 검색 횟수입니다.

	protected override async Task<ToolResult> ExecuteAsync(Input Args, AgentSession Session, CancellationToken Ct)
	{
		// 보조 Model의 회사가 가진 웹 검색 Tool로 검색하고 결과를 반환합니다.

		IModelProvider Provider = Providers.HelperProvider;
		if (Provider.CheckReady() is { } Problem)
			return ToolResult.Error(Problem);

		string CurrentMonth = DateTime.Now.ToString("MMMM yyyy", CultureInfo.InvariantCulture);

		IReadOnlyList<WebSearchResult> Results = await Provider.SearchWebAsync(new WebSearchRequest
		{
			// 보조 호출로 검색을 실행합니다.

			Model = Providers.HelperModel.Id,
			SystemPrompt = $"You are an assistant for performing a web search tool use. The current month is {CurrentMonth}.",
			Prompt = $"Perform a web search for the query: {Args.Query}",
			AllowedDomains = Args.AllowedDomains,
			BlockedDomains = Args.BlockedDomains,
			MaxUses = MaxUses
		}, Ct);

		return ToolResult.Success(Results.Count == 0 ? "No search results found." : JsonSerializer.Serialize(Results));
			// 찾은 페이지 목록을 JSON 배열로 돌려줍니다.
	}
}
