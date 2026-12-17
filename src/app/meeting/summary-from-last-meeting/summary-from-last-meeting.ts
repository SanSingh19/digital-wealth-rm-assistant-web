
import { Component, Input, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MeetingsService } from '../../services/meetings.service';
import { ClientMeetingSummary,MeetingActionProposal, MeetingActionExecutionResult } from '../../interfaces/client.interface';

@Component({
  selector: 'app-summary-from-last-meeting',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './summary-from-last-meeting.html',
  styleUrls: [
    '../meeting.component.scss',
    './summary-from-last-meeting.scss'
  ]
})
export class SummaryFromLastMeeting implements OnInit {

  meetingSummaries = signal<ClientMeetingSummary[]>([]);
  summaryData = signal<ClientMeetingSummary | null>(null);

  isRefreshing = false;
  isApproving = false;
  approvalError = '';

  isUpdatingActions = signal(false);
  isActionsUpdated = signal(false);
  updateActionsMessage = signal('');
  updateActionsError = signal('');
  actionProposals = signal<MeetingActionProposal[]>([]);

selectedActionIndexes = signal<number[]>([]);
isConfirmingActions = signal(false);
showActionsPopup = signal(false);
actionsExecutionMessage = signal('');
actionsExecutionResults =
  signal<MeetingActionExecutionResult[]>([]);

  @Input() briefId: number | null = null;
  @Input() clientId: number | null = null;

  constructor(
    private meetingsService: MeetingsService
  ) {}

  ngOnInit(): void {
    this.loadSummaries();
  }

  // Load meeting summaries for the selected client
  private loadSummaries(onDone?: () => void): void {

    if (this.clientId === null) {
      onDone?.();
      return;
    }

    const previouslySelectedDate =
      this.summaryData()?.lastMeetingDate;

    this.meetingsService
      .getSummaryFromLastMeeting(this.clientId)
      .subscribe({

        next: data => {

          const summaries = data.meetingSummaries || [];

          this.meetingSummaries.set(summaries);

          const preserved = summaries.find(
            meeting =>
              meeting.lastMeetingDate === previouslySelectedDate
          );

          this.summaryData.set(
            preserved || summaries[0] || null
          );

          onDone?.();
        },

        error: error => {

          console.error(
            'Failed to load meeting summaries:',
            error
          );

          onDone?.();
        }
      });
  }

  // Refresh meeting summaries
  refreshSummaries(): void {

    if (this.isRefreshing) {
      return;
    }

    this.isRefreshing = true;

    this.loadSummaries(() => {
      this.isRefreshing = false;
    });
  }

  // Select a previous meeting summary
  selectMeeting(lastMeetingDate: string): void {

    const selectedMeeting = this.meetingSummaries().find(
      meeting =>
        meeting.lastMeetingDate === lastMeetingDate
    );

    if (selectedMeeting) {
      this.summaryData.set(selectedMeeting);
      this.approvalError = '';
      this.isActionsUpdated.set(false);
      this.updateActionsMessage.set('');
      this.updateActionsError.set('');
      this.actionProposals.set([]);
      this.selectedActionIndexes.set([]);
      this.actionsExecutionMessage.set('');
      this.actionsExecutionResults.set([]);
      this.showActionsPopup.set(false);
    }
  }

  // Approve the selected meeting summary
  approveSummary(): void {

    const summary = this.summaryData();

    if (
      !summary ||
      summary.id == null ||
      summary.isApproved === true ||
      this.isApproving
    ) {
      return;
    }

    this.isApproving = true;
    this.approvalError = '';

    this.meetingsService
      .approveMeetingSummary(summary.id)
      .subscribe({

        next: response => {

          console.log(
            'Meeting summary approved:',
            response
          );

          // Update the selected summary after backend approval
          const approvedSummary: ClientMeetingSummary = {
            ...summary,
            isApproved: true
          };

          this.summaryData.set(approvedSummary);

          // Update the corresponding summary in the list
          this.meetingSummaries.update(summaries =>
            summaries.map(meeting =>
              meeting.id === summary.id
                ? approvedSummary
                : meeting
            )
          );

          // Reload from backend to retrieve approvedDatetime
          this.loadSummaries(() => {
            this.isApproving = false;
          });
        },

        error: error => {

          console.error(
            'Failed to approve meeting summary:',
            error
          );

          this.approvalError =
            error?.error?.message ||
            'Failed to approve the meeting summary. Please try again.';

          this.isApproving = false;
        }
      });
  }
  // Update actions for the selected meeting summary
  updateMeetingSummaryActions(): void {

    const summary = this.summaryData();

    if (
      !summary ||
      summary.id == null ||
      this.isUpdatingActions() ||
      this.isConfirmingActions() ||
      this.isActionsUpdated()
    ) {
      return;
    }

    this.isUpdatingActions.set(true);

    this.updateActionsMessage.set('');
    this.updateActionsError.set('');

    this.actionProposals.set([]);
    this.selectedActionIndexes.set([]);

    this.actionsExecutionMessage.set('');
    this.actionsExecutionResults.set([]);

    this.meetingsService
      .updateMeetingSummaryActions(summary.id)
      .subscribe({

        next: response => {

          console.log(
            'Meeting action proposals:',
            response
          );

          this.actionProposals.set(
            response.actions || []
          );
          this.showActionsPopup.set(true);

          const selectableActions =
          (response.actions || []).filter(
            action =>
            action.status === 'PENDING_CONFIRMATION' ||
            action.status === 'PENDING_REVIEW'
          );

          this.selectedActionIndexes.set(
          selectableActions.map(action => action.actionIndex)
          );

          this.updateActionsMessage.set(
            response.message
          );

          this.isUpdatingActions.set(false);
        },

        error: error => {

          console.error(
            'Failed to process meeting actions:',
            error
          );

          this.updateActionsError.set(
            error?.error?.message ||
            'Failed to process meeting actions'
          );

          this.isUpdatingActions.set(false);
        }
      });
  }

  isActionSelected(actionIndex: number): boolean {

    return this.selectedActionIndexes()
      .includes(actionIndex);
  }


  toggleActionSelection(
    actionIndex: number,
    checked: boolean
  ): void {

    if (checked) {

      this.selectedActionIndexes.update(indexes =>
        indexes.includes(actionIndex)
          ? indexes
          : [...indexes, actionIndex]
      );

    } else {

      this.selectedActionIndexes.update(indexes =>
        indexes.filter(index => index !== actionIndex)
      );
    }
  }


  hasConfirmableActions(): boolean {

    return this.actionProposals().some(
      action =>
        (action.status === 'PENDING_CONFIRMATION' ||
         action.status === 'PENDING_REVIEW') &&
        !!action.confirmToken
    );
  }

  confirmMeetingActions(): void {

    const summary = this.summaryData();

    if (
      !summary ||
      summary.id == null ||
      this.isConfirmingActions() ||
      this.isUpdatingActions() ||
      this.isActionsUpdated()
    ) {
      return;
    }

    const selectedActions =
      this.actionProposals().filter(
        action =>
          (action.status === 'PENDING_CONFIRMATION' ||
           action.status === 'PENDING_REVIEW') &&
          !!action.confirmToken &&
          this.isActionSelected(action.actionIndex)
      );

    if (!selectedActions.length) {

      this.updateActionsError.set(
        'Please select at least one action'
      );

      return;
    }

    if (!summary.rmId) {

      this.updateActionsError.set(
        'RM ID is missing'
      );

      return;
    }

    const confirmTokens =
      selectedActions.map(action => action.confirmToken!);

    this.isConfirmingActions.set(true);

    this.updateActionsError.set('');
    this.actionsExecutionMessage.set('');

    this.meetingsService
      .confirmMeetingSummaryActions(
        summary.id,
        String(summary.rmId),
        confirmTokens
      )
      .subscribe({

        next: response => {

          console.log(
            'Meeting actions execution result:',
            response
          );

          this.actionsExecutionResults.set(
            response.actions || []
          );

          this.actionsExecutionMessage.set(
            response.message
          );

          this.isConfirmingActions.set(false);

          // Check whether all proposed actions were selected
          const confirmableActions = this.actionProposals().filter(
            action =>
              (action.status === 'PENDING_CONFIRMATION' ||
               action.status === 'PENDING_REVIEW') &&
              !!action.confirmToken
          );

          const allActionsSelected =
            confirmableActions.length > 0 &&
            confirmableActions.every(action =>
              selectedActions.some(
                selected => selected.actionIndex === action.actionIndex
              )
            );

          // Prevent resubmission of already submitted tokens
          this.actionProposals.update(actions =>
            actions.map(action =>
              selectedActions.some(
                selected => selected.actionIndex === action.actionIndex
              )
                ? {
                    ...action,
                    confirmToken: undefined,
                    status: 'SUBMITTED'
                  }
                : action
            )
          );

          // Clear selected actions
          this.selectedActionIndexes.set([]);

          // Mark completed only when all actions succeeded
          if (
            response.status === 'COMPLETED' &&
            allActionsSelected
          ) {
            this.isActionsUpdated.set(true);
          }
        },

        error: error => {

          console.error(
            'Failed to confirm meeting actions:',
            error
          );

          this.updateActionsError.set(
            error?.error?.message ||
            'Failed to execute meeting actions'
          );

          this.isConfirmingActions.set(false);

          // Prevent resubmission until actions are analyzed again
          this.actionProposals.update(actions =>
            actions.map(action =>
              selectedActions.some(
                selected => selected.actionIndex === action.actionIndex
              )
                ? {
                    ...action,
                    confirmToken: undefined,
                    status: 'EXECUTION_UNKNOWN'
                  }
                : action
            )
          );

          this.selectedActionIndexes.set([]);
        }
      });
  }

  cancelMeetingActions(): void {

    if (this.isConfirmingActions()) {
      return;
    }

    this.showActionsPopup.set(false);

    this.actionProposals.set([]);
    this.selectedActionIndexes.set([]);

    this.updateActionsMessage.set('');
    this.updateActionsError.set('');

    this.actionsExecutionMessage.set('');
    this.actionsExecutionResults.set([]);

    this.isActionsUpdated.set(false);
  }

}
